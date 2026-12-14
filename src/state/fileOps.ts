import type { Workspace } from "../sync/workspace";
import { closeTabsUnder } from "./app";
import { confirmAction } from "./ui";

/** 確認してから、ファイルかフォルダを削除する。削除したらtrue */
export async function removeEntry(
  workspace: Workspace,
  path: string,
  isFolder: boolean,
): Promise<boolean> {
  const confirmed = await confirmAction({
    title: isFolder ? "フォルダを削除しますか？" : "ファイルを削除しますか？",
    message: isFolder
      ? `フォルダ ${path} と、その中のファイルをすべて削除します。削除は GitHub にコミットされます。`
      : `${path} を削除します。削除は GitHub にコミットされます。`,
    confirmLabel: "削除",
  });
  if (!confirmed) return false;
  await workspace.remove(path);
  closeTabsUnder(path);
  return true;
}
