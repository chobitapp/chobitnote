import type { GitHubClient } from "../github/client";
import { base64ToBytes } from "../lib/gitSha";
import {
  basename,
  dirname,
  imageMimeType,
  joinPath,
  relativeUrl,
  resolveRepoPath,
} from "../lib/paths";
import type { Workspace } from "../sync/workspace";
import { isDeleted } from "../types";

const objectUrls = new Map<string, Promise<string>>();

/** リポジトリ内のファイルを、<img>で表示できるURLにする。privateリポジトリの画像はAPI経由でしか読めない */
export function blobUrl(
  workspace: Workspace,
  client: GitHubClient,
  path: string,
): Promise<string> | null {
  const file = workspace.files.get(path);
  if (!file || isDeleted(file) || file.localSha === null) return null;
  const sha = file.localSha;
  let url = objectUrls.get(sha);
  if (!url) {
    url = (async () => {
      const bytes =
        file.bytes !== null
          ? base64ToBytes(file.bytes)
          : await client.getBlobBytes(workspace.meta.fullName, sha);
      const blob = new Blob([bytes as BlobPart], { type: imageMimeType(path) });
      return URL.createObjectURL(blob);
    })();
    objectUrls.set(sha, url);
    url.catch(() => objectUrls.delete(sha));
  }
  return url;
}

/** Markdown内の画像URLを表示用のURLに変える。リポジトリ内のファイルを指していなければ、そのまま返す */
export async function resolveImageUrl(
  workspace: Workspace,
  client: GitHubClient,
  fromPath: string,
  url: string,
): Promise<string> {
  const path = resolveRepoPath(fromPath, url);
  if (path === null) return url;
  return (await blobUrl(workspace, client, path)?.catch(() => url)) ?? url;
}

/** 貼り付けた画像を、文書と同じフォルダのassets/に保存し、Markdownに書く相対URLを返す */
export async function saveUploadedImage(
  workspace: Workspace,
  fromPath: string,
  file: File,
): Promise<string> {
  const dot = file.name.lastIndexOf(".");
  const stem = (dot > 0 ? file.name.slice(0, dot) : file.name) || "image";
  const ext = dot > 0 ? file.name.slice(dot) : ".png";
  const folder = joinPath(dirname(fromPath), "assets");
  let path = joinPath(folder, basename(`${stem}${ext}`));
  for (let n = 2; ; n++) {
    const existing = workspace.files.get(path);
    if (!existing || isDeleted(existing)) break;
    path = joinPath(folder, `${stem}-${n}${ext}`);
  }
  await workspace.addBinary(path, new Uint8Array(await file.arrayBuffer()));
  return relativeUrl(fromPath, path);
}
