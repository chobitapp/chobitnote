export interface RepoMeta {
  /** "owner/name" */
  fullName: string;
  branch: string;
  /** 同期済みのコミット。コミットが1つも無いリポジトリではnull */
  headSha: string | null;
  treeSha: string | null;
  private: boolean;
  openedAt: number;
}

export interface FileConflict {
  /** リモートの新しいblob。リモートで削除された時はnull */
  remoteSha: string | null;
  remoteText: string | null;
  mode: string;
}

export interface FileRecord {
  repo: string;
  path: string;
  /** gitのfile mode。"100644" など */
  mode: string;
  /** テキストとして取り込んだ内容。取り込まないファイルはnull */
  text: string | null;
  /** ブラウザで追加し、まだコミットしていないバイナリ。base64 */
  bytes: string | null;
  /** 現在の内容のblob sha。ローカルで削除済みならnull */
  localSha: string | null;
  /** 同期済みのコミットで、このpathにあるblob sha。リモートに無ければnull */
  remoteSha: string | null;
  conflict?: FileConflict;
  /** 内容が最後に変わった時刻（ms）。ローカルの編集は編集した時刻、GitHubから取り込んだ内容はそのpathを最後に変えたコミットの時刻。まだ分からなければundefined */
  updatedAt?: number;
}

export function isDirty(file: FileRecord): boolean {
  return file.localSha !== file.remoteSha;
}

export function isDeleted(file: FileRecord): boolean {
  return file.localSha === null;
}

/** サイドバーのツリーに載るファイルか。削除済みでも、競合が残っている間は載る */
export function isListed(file: FileRecord | undefined): boolean {
  return file !== undefined && (!isDeleted(file) || Boolean(file.conflict));
}

export interface RepoSummary {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  pushedAt: string | null;
}

export interface UserInfo {
  login: string;
  avatarUrl: string;
}

export type SyncPhase =
  | "idle"
  | "cloning"
  | "pulling"
  | "committing"
  | "offline"
  | "unauthenticated"
  | "tooLarge"
  | "error";

export interface SyncStatus {
  phase: SyncPhase;
  message?: string;
  progress?: { done: number; total: number };
  lastSyncedAt?: number;
}
