import { type FileRecord, isDirty } from "../types";

export interface RemoteFile {
  path: string;
  sha: string;
  mode: string;
}

export type MergeAction =
  /** リモートの内容をローカルに取り込む */
  | { type: "take"; path: string; sha: string; mode: string }
  /** リモートで削除されたので、ローカルからも消す */
  | { type: "remove"; path: string }
  /** ローカルの変更を残したまま、比較の基準だけをリモートの新しいshaに進める */
  | { type: "rebase"; path: string; remoteSha: string | null }
  /** ローカルとリモートの両方で変更された */
  | { type: "conflict"; path: string; remoteSha: string | null; mode: string }
  /** 競合していたが、リモートが基準の内容に戻った */
  | { type: "clearConflict"; path: string };

/** リモートの新しいtreeをローカルに取り込む手順を決める。ローカルの未コミットの変更は上書きしない */
export function planMerge(
  local: Iterable<FileRecord>,
  remote: Iterable<RemoteFile>,
): MergeAction[] {
  const actions: MergeAction[] = [];
  const remoteByPath = new Map<string, RemoteFile>();
  for (const file of remote) remoteByPath.set(file.path, file);
  const seen = new Set<string>();

  for (const file of local) {
    seen.add(file.path);
    const incoming = remoteByPath.get(file.path);
    const incomingSha = incoming?.sha ?? null;

    if (!isDirty(file)) {
      if (!incoming) {
        actions.push({ type: "remove", path: file.path });
      } else if (incoming.sha !== file.remoteSha) {
        actions.push({ type: "take", ...incoming });
      }
      continue;
    }

    if (incomingSha === file.localSha) {
      actions.push({ type: "rebase", path: file.path, remoteSha: incomingSha });
    } else if (incomingSha === file.remoteSha) {
      if (file.conflict)
        actions.push({ type: "clearConflict", path: file.path });
    } else if (!file.conflict || incomingSha !== file.conflict.remoteSha) {
      actions.push({
        type: "conflict",
        path: file.path,
        remoteSha: incomingSha,
        mode: incoming?.mode ?? file.mode,
      });
    }
  }

  for (const file of remoteByPath.values()) {
    if (!seen.has(file.path)) actions.push({ type: "take", ...file });
  }
  return actions;
}
