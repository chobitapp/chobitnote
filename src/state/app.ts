import { create } from "zustand";
import { logout as requestLogout, WorkerTokenSource } from "../github/auth";
import {
  GitHubClient,
  GitHubError,
  UnauthenticatedError,
} from "../github/client";
import { SearchClient } from "../search/searchClient";
import { LocalStore } from "../store/db";
import { Workspace } from "../sync/workspace";
import {
  type FileRecord,
  isListed,
  type RepoMeta,
  type RepoSummary,
  type SyncStatus,
  type UserInfo,
} from "../types";

const POLL_INTERVAL_MS = 60_000;
const MIN_SYNC_INTERVAL_MS = 10_000;

export interface Route {
  /** "owner/name" */
  repo: string | null;
  path: string | null;
}

interface AppState {
  booting: boolean;
  demo: boolean;
  auth: "unknown" | "in" | "out";
  user: UserInfo | null;
  route: Route;
  localRepos: RepoMeta[];
  workspace: Workspace | null;
  /** リポジトリを開けなかった理由 */
  repoError: string | null;
  /** 同じリポジトリを別のタブが開いている */
  blocked: boolean;
  files: ReadonlyMap<string, FileRecord>;
  /** ツリーに載るpathの集合が変わった時だけ、filesに差し替える。ツリーの組み立てはファイル数に比例して重いので、文書の編集のたびには行わない */
  treeFiles: ReadonlyMap<string, FileRecord>;
  /** リモートの内容で置き換わる度に増える。開いているエディタを作り直す合図 */
  revisions: Record<string, number>;
  status: SyncStatus;
  toast: string | null;
}

export const useApp = create<AppState>(() => ({
  booting: true,
  demo: false,
  auth: "unknown",
  user: null,
  route: { repo: null, path: null },
  localRepos: [],
  workspace: null,
  repoError: null,
  blocked: false,
  files: new Map(),
  treeFiles: new Map(),
  revisions: {},
  status: { phase: "idle" },
  toast: null,
}));

export const search = new SearchClient();

let store: LocalStore;
let client: GitHubClient;
let releaseRepoLock: (() => void) | null = null;
let lastSyncAt = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function github(): GitHubClient {
  return client;
}

export function parseRoute(pathname: string): Route {
  const match = /^\/gh\/([^/]+)\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!match) return { repo: null, path: null };
  const path = match[3] ? safeDecode(match[3]) : null;
  return { repo: `${match[1]}/${match[2]}`, path: path || null };
}

export function routeUrl(route: Route): string {
  if (!route.repo) return "/";
  const path = route.path
    ? `/${route.path.split("/").map(encodeURIComponent).join("/")}`
    : "";
  return `/gh/${route.repo}${path}${location.search}`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function showToast(message: string): void {
  clearTimeout(toastTimer);
  useApp.setState({ toast: message });
  toastTimer = setTimeout(() => useApp.setState({ toast: null }), 5000);
}

/** ユーザー操作から呼ぶ処理を包み、失敗を画面に出す */
export async function attempt(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error));
  }
}

export async function boot(): Promise<void> {
  store = await LocalStore.open();
  const demo =
    import.meta.env.DEV && new URLSearchParams(location.search).has("demo");
  if (import.meta.env.DEV && demo) {
    const { createDemoClient } = await import("../dev/demo");
    client = await createDemoClient();
  } else {
    client = new GitHubClient(new WorkerTokenSource());
  }

  const route = parseRoute(location.pathname);
  useApp.setState({ demo, route, localRepos: await store.listRepos() });

  window.addEventListener("popstate", () => {
    void applyRoute(parseRoute(location.pathname));
  });
  window.addEventListener("online", () => void syncNow(true));
  window.addEventListener("focus", () => void syncNow());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
    else void useApp.getState().workspace?.flush();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, POLL_INTERVAL_MS);

  void checkAuth();
  if (route.repo) await openRepo(route.repo);
  useApp.setState({ booting: false });
}

async function checkAuth(): Promise<void> {
  try {
    const user = await client.getUser();
    useApp.setState({ auth: "in", user });
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      useApp.setState({ auth: "out", user: null });
    }
  }
}

export async function logout(): Promise<void> {
  await requestLogout();
  useApp.setState({ auth: "out", user: null });
}

export async function listRemoteRepos(): Promise<RepoSummary[]> {
  const installations = await client.listInstallations();
  const lists = await Promise.all(
    installations.map((installation) =>
      client.listInstallationRepos(installation.id),
    ),
  );
  return lists.flat().sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export function navigate(route: Route, replace = false): void {
  const url = routeUrl(route);
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  void applyRoute(route);
}

async function applyRoute(route: Route): Promise<void> {
  const previous = useApp.getState().route;
  useApp.setState({ route });
  if (route.repo !== previous.repo) {
    await closeRepo();
    if (route.repo) await openRepo(route.repo);
    else useApp.setState({ localRepos: await store.listRepos() });
  }
}

async function closeRepo(): Promise<void> {
  const { workspace } = useApp.getState();
  if (workspace) {
    await workspace.flush();
    workspace.dispose();
  }
  releaseRepoLock?.();
  releaseRepoLock = null;
  search.reset();
  useApp.setState({
    workspace: null,
    files: new Map(),
    treeFiles: new Map(),
    revisions: {},
    repoError: null,
    blocked: false,
    status: { phase: "idle" },
  });
}

async function openRepo(fullName: string): Promise<void> {
  if (!(await acquireRepoLock(fullName))) {
    useApp.setState({ blocked: true });
    return;
  }
  try {
    const workspace = await Workspace.open(store, client, fullName, {
      onFiles: (files, changed, replaced) => {
        const previous = useApp.getState();
        if (previous.workspace !== workspace) return;
        const revisions = { ...previous.revisions };
        for (const path of replaced) {
          revisions[path] = (revisions[path] ?? 0) + 1;
        }
        const treeChanged = changed.some(
          (path) =>
            isListed(previous.files.get(path)) !== isListed(files.get(path)),
        );
        useApp.setState({
          files,
          revisions,
          treeFiles: treeChanged ? files : previous.treeFiles,
        });
        search.setFiles(files);
      },
      onStatus: (status) => {
        if (useApp.getState().workspace !== workspace) return;
        useApp.setState({ status });
        if (status.phase === "unauthenticated") {
          useApp.setState({ auth: "out", user: null });
        }
      },
    });
    useApp.setState({
      workspace,
      files: workspace.files,
      treeFiles: workspace.files,
    });
    search.setFiles(workspace.files);
    lastSyncAt = Date.now();
    void workspace.sync();
  } catch (error) {
    releaseRepoLock?.();
    releaseRepoLock = null;
    useApp.setState({ repoError: describeOpenError(error) });
  }
}

function describeOpenError(error: unknown): string {
  if (error instanceof UnauthenticatedError) {
    return "このリポジトリを開くには、GitHub との連携が必要です。";
  }
  if (error instanceof GitHubError && error.status === 404) {
    return "リポジトリが見つかりません。chobitnote の GitHub App に、このリポジトリへのアクセスが許可されているか確認してください。";
  }
  if (error instanceof TypeError) {
    return "GitHub に接続できません。このリポジトリはまだブラウザに取り込まれていない為、オフラインでは開けません。";
  }
  return error instanceof Error ? error.message : String(error);
}

// 2つのタブが同じローカルコピーを別々に書き換えると、未コミットの変更が食い違う
function acquireRepoLock(fullName: string): Promise<boolean> {
  return new Promise((resolve) => {
    void navigator.locks.request(
      `chobitnote-repo:${fullName}`,
      { ifAvailable: true },
      (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        resolve(true);
        return new Promise<void>((release) => {
          releaseRepoLock = release;
        });
      },
    );
  });
}

async function syncNow(force = false): Promise<void> {
  const { workspace } = useApp.getState();
  if (!workspace) return;
  if (!force && Date.now() - lastSyncAt < MIN_SYNC_INTERVAL_MS) return;
  lastSyncAt = Date.now();
  await workspace.sync();
}

export function retrySync(): void {
  void syncNow(true);
}

export async function forgetRepo(fullName: string): Promise<void> {
  await store.removeRepo(fullName);
  useApp.setState({ localRepos: await store.listRepos() });
}
