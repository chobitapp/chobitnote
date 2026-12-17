import {
  type GitHubClient,
  type TreeChange,
  UnauthenticatedError,
} from "../github/client";
import { bytesToBase64, gitBlobSha } from "../lib/gitSha";
import { dirname, isTextPath } from "../lib/paths";
import type { LocalStore } from "../store/db";
import {
  type FileRecord,
  isDeleted,
  isDirty,
  type RepoMeta,
  type SyncStatus,
} from "../types";
import { planMerge, type RemoteFile } from "./merge";

const DEFAULT_COMMIT_IDLE_MS = 5000;
const MAX_COMMIT_ATTEMPTS = 3;
const SYMLINK_MODE = "120000";

export interface WorkspaceEvents {
  /** changedは書き換えたか消したpath、replacedはそのうちリモートの内容で置き換わったpath */
  onFiles(
    files: ReadonlyMap<string, FileRecord>,
    changed: string[],
    replaced: string[],
  ): void;
  onStatus(status: SyncStatus): void;
}

export interface WorkspaceOptions {
  commitIdleMs?: number;
}

interface CommitUnit {
  paths: string[];
  message?: string;
}

/** GitHubがファイル一覧を途中で打ち切る大きさのリポジトリ。一覧に無いpathの有無が分からないので、取り込みもコミットもできない */
export class RepoTooLargeError extends Error {
  constructor() {
    super(
      "このリポジトリはファイル数が多く、GitHub がファイル一覧を途中で打ち切る為、chobitnote では扱えません",
    );
    this.name = "RepoTooLargeError";
  }
}

/** 1つのリポジトリのローカルコピーを持ち、GitHubとの取り込みとコミットを行う */
export class Workspace {
  private fileMap: Map<string, FileRecord>;
  private remoteQueue: Promise<unknown> = Promise.resolve();
  private localQueue: Promise<unknown> = Promise.resolve();
  private readonly editTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private status: SyncStatus = { phase: "idle" };
  private disposed = false;
  private tooLarge = false;
  private readonly commitIdleMs: number;

  private constructor(
    private readonly store: LocalStore,
    private readonly github: GitHubClient,
    private repoMeta: RepoMeta,
    files: FileRecord[],
    private readonly events: WorkspaceEvents,
    options: WorkspaceOptions,
  ) {
    this.fileMap = new Map(files.map((file) => [file.path, file]));
    this.commitIdleMs = options.commitIdleMs ?? DEFAULT_COMMIT_IDLE_MS;
  }

  /** ローカルコピーがあればそれを開く。無ければリポジトリ情報だけ取得する。内容の取り込みはsync()で行う */
  static async open(
    store: LocalStore,
    github: GitHubClient,
    fullName: string,
    events: WorkspaceEvents,
    options: WorkspaceOptions = {},
  ): Promise<Workspace> {
    let meta = await store.getRepo(fullName);
    if (!meta) {
      const repo = await github.getRepo(fullName);
      meta = {
        fullName: repo.fullName,
        branch: repo.defaultBranch,
        headSha: null,
        treeSha: null,
        private: repo.private,
        openedAt: Date.now(),
      };
    } else {
      meta = { ...meta, openedAt: Date.now() };
    }
    await store.putRepo(meta);
    const files = await store.getFiles(meta.fullName);
    return new Workspace(store, github, meta, files, events, options);
  }

  get meta(): RepoMeta {
    return this.repoMeta;
  }

  get files(): ReadonlyMap<string, FileRecord> {
    return this.fileMap;
  }

  get isCloned(): boolean {
    return this.repoMeta.headSha !== null || this.fileMap.size > 0;
  }

  dispose(): void {
    this.disposed = true;
    for (const timer of this.editTimers.values()) clearTimeout(timer);
    this.editTimers.clear();
  }

  // ---- ローカルの操作 ----

  writeText(path: string, text: string): Promise<void> {
    return this.local(async () => {
      const current = this.fileMap.get(path);
      //削除・移動の直後に、閉じかけのエディタから届く書き込みでファイルを復活させない
      if (!current || isDeleted(current) || current.text === text) return;
      const localSha = await gitBlobSha(text);
      await this.putFiles([
        { ...current, text, bytes: null, localSha, updatedAt: Date.now() },
      ]);
      this.scheduleEditCommit(path);
    });
  }

  createFile(path: string, text = ""): Promise<void> {
    return this.local(async () => {
      this.assertVacant(path);
      const localSha = await gitBlobSha(text);
      const tombstone = this.fileMap.get(path);
      await this.putFiles([
        {
          repo: this.repoMeta.fullName,
          path,
          mode: "100644",
          text,
          bytes: null,
          localSha,
          remoteSha: tombstone?.remoteSha ?? null,
          conflict: tombstone?.conflict,
          updatedAt: Date.now(),
        },
      ]);
      this.scheduleEditCommit(path);
    });
  }

  addBinary(path: string, bytes: Uint8Array): Promise<void> {
    return this.local(async () => {
      this.assertVacant(path);
      const localSha = await gitBlobSha(bytes);
      const tombstone = this.fileMap.get(path);
      await this.putFiles([
        {
          repo: this.repoMeta.fullName,
          path,
          mode: "100644",
          text: null,
          bytes: bytesToBase64(bytes),
          localSha,
          remoteSha: tombstone?.remoteSha ?? null,
          conflict: tombstone?.conflict,
          updatedAt: Date.now(),
        },
      ]);
      this.commitSoon({ paths: [path] });
    });
  }

  /** ファイル、またはフォルダ配下の全ファイルを削除する */
  remove(path: string): Promise<void> {
    return this.local(async () => {
      const targets = this.liveFilesUnder(path);
      if (targets.length === 0) return;
      const put: FileRecord[] = [];
      const removed: string[] = [];
      for (const file of targets) {
        if (file.remoteSha === null && !file.conflict) removed.push(file.path);
        else put.push(toTombstone(file));
      }
      await this.putFiles(put, removed);
      this.commitSoon({
        paths: targets.map((file) => file.path),
        message: `${path} を削除`,
      });
    });
  }

  /** ファイル、またはフォルダを移動・改名する */
  move(from: string, to: string): Promise<void> {
    return this.local(async () => {
      if (from === to) return;
      if (to.startsWith(`${from}/`)) {
        throw new Error("フォルダを自分自身の中には移動できません");
      }
      const targets = this.liveFilesUnder(from);
      if (targets.length === 0) return;
      const put: FileRecord[] = [];
      const removed: string[] = [];
      const touched: string[] = [];
      for (const file of targets) {
        const destination = to + file.path.slice(from.length);
        this.assertVacant(destination);
        const tombstone = this.fileMap.get(destination);
        put.push({
          ...file,
          path: destination,
          remoteSha: tombstone?.remoteSha ?? null,
          conflict: tombstone?.conflict,
        });
        if (file.remoteSha === null && !file.conflict) removed.push(file.path);
        else put.push(toTombstone(file));
        touched.push(file.path, destination);
      }
      await this.putFiles(put, removed);
      for (const file of targets) this.cancelEditCommit(file.path);
      this.commitSoon({ paths: touched, message: `${from} を ${to} に変更` });
    });
  }

  /** 競合しているファイルで、自分の変更とリモートの内容のどちらを残すか決める */
  resolveConflict(path: string, keep: "mine" | "theirs"): Promise<void> {
    return this.local(async () => {
      const file = this.fileMap.get(path);
      if (!file?.conflict) return;
      const { conflict, ...rest } = file;
      if (keep === "mine") {
        const resolved = { ...rest, remoteSha: conflict.remoteSha };
        if (resolved.localSha === null && resolved.remoteSha === null) {
          await this.putFiles([], [path]);
        } else {
          await this.putFiles([resolved]);
          this.commitSoon({ paths: [path] });
        }
      } else if (conflict.remoteSha === null) {
        await this.putFiles([], [path], [path]);
      } else {
        const { updatedAt: _, ...unchanged } = rest;
        await this.putFiles(
          [
            {
              ...unchanged,
              mode: conflict.mode,
              text: conflict.remoteText,
              bytes: null,
              localSha: conflict.remoteSha,
              remoteSha: conflict.remoteSha,
            },
          ],
          [],
          [path],
        );
      }
    });
  }

  // ---- GitHubとの同期 ----

  /** リモートの更新を取り込み、未コミットの変更があればコミットする */
  sync(): Promise<void> {
    return this.remote(async () => {
      await this.pull();
      await this.commitLeftovers();
      await this.fillUpdatedAt();
    });
  }

  /** 入力停止を待っている変更を、待たずにコミットする */
  flush(): Promise<void> {
    const paths = [...this.editTimers.keys()];
    for (const path of paths) this.cancelEditCommit(path);
    if (paths.length === 0) return this.remoteQueue.then(() => undefined);
    return this.remote(async () => {
      for (const path of paths) await this.commit({ paths: [path] });
    });
  }

  private scheduleEditCommit(path: string): void {
    this.cancelEditCommit(path);
    if (this.disposed) return;
    this.editTimers.set(
      path,
      setTimeout(() => {
        this.editTimers.delete(path);
        this.commitSoon({ paths: [path] });
      }, this.commitIdleMs),
    );
    this.emitStatus();
  }

  private cancelEditCommit(path: string): void {
    const timer = this.editTimers.get(path);
    if (timer !== undefined) clearTimeout(timer);
    this.editTimers.delete(path);
  }

  private commitSoon(unit: CommitUnit): void {
    for (const path of unit.paths) this.cancelEditCommit(path);
    void this.remote(() => this.commit(unit));
  }

  private async pull(): Promise<void> {
    if (this.tooLarge) throw new RepoTooLargeError();
    const { fullName, branch } = this.repoMeta;
    const head = await this.github.getHead(fullName, branch);
    if (!head || head.commitSha === this.repoMeta.headSha) return;

    const cloning = this.repoMeta.headSha === null;
    this.setStatus({ phase: cloning ? "cloning" : "pulling" });
    const { entries, truncated } = await this.github.getTree(
      fullName,
      head.treeSha,
    );
    if (truncated) {
      this.tooLarge = true;
      throw new RepoTooLargeError();
    }
    const remote: RemoteFile[] = entries
      .filter((entry) => entry.type === "blob")
      .map(({ path, sha, mode }) => ({ path, sha, mode }));

    const wanted = planMerge(this.fileMap.values(), remote).flatMap(
      (action) => {
        if (action.type !== "take" && action.type !== "conflict") return [];
        const sha = action.type === "take" ? action.sha : action.remoteSha;
        return sha !== null && wantsText(action.path, action.mode) ? [sha] : [];
      },
    );
    const texts = await this.github.getBlobTexts(fullName, wanted, (done) => {
      this.setStatus({
        phase: cloning ? "cloning" : "pulling",
        progress: { done, total: new Set(wanted).size },
      });
    });

    // blobの取得中にローカルで編集されたファイルを上書きしないよう、取り込む手順を決め直す
    const put: FileRecord[] = [];
    const removed: string[] = [];
    const replaced: string[] = [];
    for (const action of planMerge(this.fileMap.values(), remote)) {
      const current = this.fileMap.get(action.path);
      switch (action.type) {
        case "take":
          put.push({
            repo: fullName,
            path: action.path,
            mode: action.mode,
            text: wantsText(action.path, action.mode)
              ? (texts.get(action.sha) ?? null)
              : null,
            bytes: null,
            localSha: action.sha,
            remoteSha: action.sha,
          });
          replaced.push(action.path);
          break;
        case "remove":
          removed.push(action.path);
          replaced.push(action.path);
          break;
        case "rebase":
          if (!current) break;
          if (current.localSha === null && action.remoteSha === null) {
            removed.push(action.path);
          } else {
            const { conflict: _, ...rest } = current;
            put.push({ ...rest, remoteSha: action.remoteSha, bytes: null });
          }
          break;
        case "conflict":
          if (!current) break;
          put.push({
            ...current,
            conflict: {
              remoteSha: action.remoteSha,
              remoteText:
                action.remoteSha === null
                  ? null
                  : (texts.get(action.remoteSha) ?? null),
              mode: action.mode,
            },
          });
          break;
        case "clearConflict": {
          if (!current) break;
          const { conflict: _, ...rest } = current;
          put.push(rest);
          break;
        }
      }
    }
    this.repoMeta = {
      ...this.repoMeta,
      headSha: head.commitSha,
      treeSha: head.treeSha,
    };
    await this.putFiles(put, removed, replaced, this.repoMeta);
  }

  /** GitHubから取り込んだまま更新日時の分からないテキストファイルに、そのpathを最後に変えたコミットの時刻を入れる */
  private async fillUpdatedAt(): Promise<void> {
    const { fullName, headSha } = this.repoMeta;
    if (headSha === null) return;
    const unknown = (files: Iterable<FileRecord>) =>
      [...files].filter(
        (file) =>
          file.updatedAt === undefined &&
          file.remoteSha !== null &&
          file.localSha === file.remoteSha &&
          !file.conflict &&
          isTextPath(file.path),
      );
    const targets = unknown(this.fileMap.values());
    if (targets.length === 0) return;
    let times: Map<string, number>;
    try {
      times = await this.github.getLastCommitTimes(
        fullName,
        headSha,
        targets.map((file) => file.path),
      );
    } catch (error) {
      // 更新日時は一覧の並びに使うだけなので、取れなくても同期は失敗にしない。次の同期で取り直す
      if (error instanceof UnauthenticatedError) throw error;
      console.warn("更新日時を取得できませんでした", error);
      return;
    }
    // 問い合わせの間に編集や取り込みで変わったファイルは、今の状態を見て決め直す
    const put = unknown(this.fileMap.values()).flatMap((file) => {
      const updatedAt = times.get(file.path);
      return updatedAt === undefined ? [] : [{ ...file, updatedAt }];
    });
    if (put.length > 0) await this.putFiles(put);
  }

  private async commitLeftovers(): Promise<void> {
    const paths = [...this.fileMap.values()]
      .filter(
        (file) =>
          isDirty(file) && !file.conflict && !this.editTimers.has(file.path),
      )
      .map((file) => file.path);
    if (paths.length > 0) await this.commit({ paths });
  }

  private async commit(unit: CommitUnit): Promise<void> {
    // 一覧に無いpathへのコミットは、GitHub上の見えていないファイルを上書きしうる
    if (this.tooLarge) throw new RepoTooLargeError();
    const { fullName, branch } = this.repoMeta;
    for (let attempt = 0; attempt < MAX_COMMIT_ATTEMPTS; attempt++) {
      const targets = unit.paths
        .map((path) => this.fileMap.get(path))
        .filter(
          (file): file is FileRecord =>
            file !== undefined && isDirty(file) && !file.conflict,
        );
      if (targets.length === 0) return;
      this.setStatus({ phase: "committing" });
      const message = unit.message ?? defaultMessage(targets);

      const { headSha, treeSha } = this.repoMeta;
      if (headSha === null || treeSha === null) {
        await this.commitToEmptyRepo(targets, message);
        return;
      }

      const changes: TreeChange[] = [];
      for (const file of targets) {
        if (file.localSha === null) {
          changes.push({ path: file.path, mode: "100644", sha: null });
        } else if (file.text !== null) {
          changes.push({
            path: file.path,
            mode: file.mode,
            content: file.text,
          });
        } else if (file.bytes !== null) {
          const sha = await this.github.createBlob(fullName, file.bytes);
          changes.push({ path: file.path, mode: file.mode, sha });
        } else {
          changes.push({
            path: file.path,
            mode: file.mode,
            sha: file.localSha,
          });
        }
      }
      const newTree = await this.github.createTree(fullName, treeSha, changes);
      let newHead = headSha;
      if (newTree !== treeSha) {
        newHead = await this.github.createCommit(
          fullName,
          message,
          newTree,
          headSha,
        );
        if (!(await this.github.advanceBranch(fullName, branch, newHead))) {
          await this.pull();
          continue;
        }
      }
      await this.markCommitted(targets, newHead, newTree);
      return;
    }
    throw new Error(
      "リモートの更新が続いている為、コミットできませんでした。少し待つと再試行します",
    );
  }

  private async commitToEmptyRepo(
    targets: FileRecord[],
    message: string,
  ): Promise<void> {
    const { fullName, branch } = this.repoMeta;
    for (const file of targets) {
      if (file.localSha === null) continue;
      const base64 =
        file.bytes ?? bytesToBase64(new TextEncoder().encode(file.text ?? ""));
      await this.github.createFirstFile(fullName, file.path, base64, message);
    }
    const head = await this.github.getHead(fullName, branch);
    if (!head) throw new Error("最初のコミットを作成できませんでした");
    await this.markCommitted(targets, head.commitSha, head.treeSha);
  }

  //コミットの送信中にも編集は進むので、送信した時点の内容だけを同期済みにする
  private async markCommitted(
    committed: FileRecord[],
    headSha: string,
    treeSha: string,
  ): Promise<void> {
    const put: FileRecord[] = [];
    const removed: string[] = [];
    for (const sent of committed) {
      const current = this.fileMap.get(sent.path);
      if (!current) {
        if (sent.localSha !== null) {
          put.push({ ...toTombstone(sent), remoteSha: sent.localSha });
        }
      } else if (current.localSha === null && sent.localSha === null) {
        removed.push(sent.path);
      } else {
        put.push({
          ...current,
          remoteSha: sent.localSha,
          bytes: current.localSha === sent.localSha ? null : current.bytes,
        });
      }
    }
    this.repoMeta = { ...this.repoMeta, headSha, treeSha };
    await this.putFiles(put, removed, [], this.repoMeta);
  }

  // ---- 内部の共通処理 ----

  private liveFilesUnder(path: string): FileRecord[] {
    return [...this.fileMap.values()].filter(
      (file) =>
        !isDeleted(file) &&
        (file.path === path || file.path.startsWith(`${path}/`)),
    );
  }

  private assertVacant(path: string): void {
    const existing = this.fileMap.get(path);
    if (existing && !isDeleted(existing)) {
      throw new Error(`${path} は既に存在します`);
    }
    const prefix = `${path}/`;
    for (const file of this.fileMap.values()) {
      if (!isDeleted(file) && file.path.startsWith(prefix)) {
        throw new Error(`${path} は既にフォルダとして存在します`);
      }
    }
    // gitのtreeは、同じpathにファイルとフォルダを並べられない
    for (let dir = dirname(path); dir !== ""; dir = dirname(dir)) {
      const file = this.fileMap.get(dir);
      if (file && !isDeleted(file)) {
        throw new Error(`${dir} は既にファイルとして存在します`);
      }
    }
  }

  private async putFiles(
    put: FileRecord[],
    removed: string[] = [],
    replaced: string[] = [],
    meta?: RepoMeta,
  ): Promise<void> {
    const next = new Map(this.fileMap);
    for (const path of removed) next.delete(path);
    for (const file of put) next.set(file.path, file);
    this.fileMap = next;
    this.events.onFiles(
      next,
      [...removed, ...put.map((file) => file.path)],
      replaced,
    );
    this.emitStatus();
    const repo = this.repoMeta.fullName;
    await this.store.apply({
      put,
      remove: removed
        .filter((path) => !put.some((file) => file.path === path))
        .map((path) => ({ repo, path })),
      meta,
    });
  }

  private local<T>(task: () => Promise<T>): Promise<T> {
    const result = this.localQueue.then(task);
    this.localQueue = result.catch(() => undefined);
    return result;
  }

  private remote(task: () => Promise<void>): Promise<void> {
    const result = this.remoteQueue.then(async () => {
      if (this.disposed) return;
      try {
        await task();
        this.setStatus({ phase: "idle", lastSyncedAt: Date.now() });
      } catch (error) {
        this.setStatus(toErrorStatus(error));
      }
    });
    this.remoteQueue = result;
    return result;
  }

  private setStatus(status: SyncStatus): void {
    this.status = {
      lastSyncedAt: this.status.lastSyncedAt,
      ...status,
    };
    this.emitStatus();
  }

  private emitStatus(): void {
    if (!this.disposed) this.events.onStatus(this.status);
  }
}

function wantsText(path: string, mode: string): boolean {
  return isTextPath(path) && mode !== SYMLINK_MODE;
}

function toTombstone(file: FileRecord): FileRecord {
  return { ...file, text: null, bytes: null, localSha: null };
}

function defaultMessage(targets: FileRecord[]): string {
  const [first] = targets;
  if (targets.length !== 1 || !first) {
    return `${targets.length} 件のファイルを更新`;
  }
  if (first.localSha === null) return `${first.path} を削除`;
  if (first.remoteSha === null) return `${first.path} を作成`;
  return `${first.path} を更新`;
}

function toErrorStatus(error: unknown): SyncStatus {
  if (error instanceof UnauthenticatedError) {
    return { phase: "unauthenticated", message: error.message };
  }
  if (error instanceof RepoTooLargeError) {
    return { phase: "tooLarge", message: error.message };
  }
  // fetchは通信できない時にTypeErrorを投げる
  if (error instanceof TypeError || globalThis.navigator?.onLine === false) {
    return { phase: "offline" };
  }
  return {
    phase: "error",
    message: error instanceof Error ? error.message : String(error),
  };
}
