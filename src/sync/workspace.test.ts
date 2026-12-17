import "fake-indexeddb/auto";
import { expect, test } from "vitest";
import { FakeGitHub } from "../dev/fakeGitHub";
import { GitHubClient } from "../github/client";
import { LocalStore } from "../store/db";
import { Workspace } from "./workspace";

let dbCount = 0;

async function setup(
  files: Record<string, string>,
  prepare?: (remote: FakeGitHub) => void,
) {
  const remote = await FakeGitHub.create(files);
  prepare?.(remote);
  const client = new GitHubClient(
    { getToken: async () => "test", invalidate: () => {} },
    remote.fetch,
  );
  const store = await LocalStore.open(`test-${dbCount++}`);
  const workspace = await Workspace.open(
    store,
    client,
    remote.fullName,
    { onFiles: () => {}, onStatus: () => {} },
    { commitIdleMs: 60_000 },
  );
  await workspace.sync();
  return { remote, workspace, store, client };
}

test("ローカルとリモートで同じファイルが変更されたら、どちらの内容も失わずに競合として残す", async () => {
  const { remote, workspace } = await setup({ "a.md": "base\n" });

  await workspace.writeText("a.md", "mine\n");
  await remote.pushFromElsewhere({ "a.md": "theirs\n" });
  await workspace.flush();
  await workspace.sync();

  const file = workspace.files.get("a.md");
  expect(file?.text).toBe("mine\n");
  expect(file?.conflict?.remoteText).toBe("theirs\n");
  expect(remote.read("a.md")).toBe("theirs\n");
});

test("競合しているファイルは、解決するまでコミットしない", async () => {
  const { remote, workspace } = await setup({ "a.md": "base\n" });
  await workspace.writeText("a.md", "mine\n");
  await remote.pushFromElsewhere({ "a.md": "theirs\n" });
  await workspace.sync();
  const commitsBefore = remote.log.length;

  await workspace.writeText("a.md", "mine 2\n");
  await workspace.flush();
  await workspace.sync();

  expect(remote.log.length).toBe(commitsBefore);
  expect(remote.read("a.md")).toBe("theirs\n");
});

test("リモートが先に進んでいても、別のファイルの変更は両方残る", async () => {
  const { remote, workspace } = await setup({ "a.md": "a\n", "b.md": "b\n" });

  await workspace.writeText("a.md", "a edited\n");
  await remote.pushFromElsewhere({ "b.md": "b edited elsewhere\n" });
  await workspace.flush();

  expect(remote.read("a.md")).toBe("a edited\n");
  expect(remote.read("b.md")).toBe("b edited elsewhere\n");
  expect(workspace.files.get("b.md")?.text).toBe("b edited elsewhere\n");
  expect(workspace.files.get("a.md")?.conflict).toBeUndefined();
});

test("ローカルで削除したファイルがリモートで変更されていたら、リモートから消さない", async () => {
  const { remote, workspace } = await setup({ "a.md": "base\n" });

  await remote.pushFromElsewhere({ "a.md": "theirs\n" });
  await workspace.remove("a.md");
  await workspace.sync();

  expect(remote.read("a.md")).toBe("theirs\n");
  expect(workspace.files.get("a.md")?.conflict?.remoteText).toBe("theirs\n");
});

test("コミットの送信中に進んだ編集は、未コミットとして残り次のコミットで送られる", async () => {
  const { remote, workspace } = await setup({ "a.md": "base\n" });

  await workspace.writeText("a.md", "first\n");
  const flushing = workspace.flush();
  await workspace.writeText("a.md", "second\n");
  await flushing;
  expect(remote.read("a.md")).toBe("first\n");
  await workspace.flush();

  expect(remote.read("a.md")).toBe("second\n");
});

test("フォルダの改名は、配下のファイルをまとめて1コミットで移す", async () => {
  const { remote, workspace } = await setup({
    "old/a.md": "a\n",
    "old/sub/b.md": "b\n",
  });
  const commitsBefore = remote.log.length;

  await workspace.move("old", "new");
  await workspace.sync();

  expect(remote.read("old/a.md")).toBeNull();
  expect(remote.read("new/a.md")).toBe("a\n");
  expect(remote.read("new/sub/b.md")).toBe("b\n");
  expect(remote.log.length).toBe(commitsBefore + 1);
});

test("再読み込みしても、未コミットの変更はローカルに残っている", async () => {
  const { remote, workspace, store, client } = await setup({
    "a.md": "base\n",
  });
  await workspace.writeText("a.md", "offline edit\n");
  workspace.dispose();

  const reopened = await Workspace.open(store, client, remote.fullName, {
    onFiles: () => {},
    onStatus: () => {},
  });
  expect(reopened.files.get("a.md")?.text).toBe("offline edit\n");

  await reopened.sync();
  expect(remote.read("a.md")).toBe("offline edit\n");
});

test("ファイル一覧が打ち切られたリポジトリでは、一覧に無いファイルを上書きするコミットをしない", async () => {
  const { remote, workspace } = await setup(
    { "a.md": "a\n", "b.md": "theirs\n" },
    (fake) => {
      fake.treeLimit = 1;
    },
  );
  const commitsBefore = remote.log.length;

  await workspace.createFile("b.md", "mine\n");
  await workspace.flush();
  await workspace.sync();

  expect(remote.read("b.md")).toBe("theirs\n");
  expect(remote.log.length).toBe(commitsBefore);
});

test("フォルダの中のpathでファイルを作ると、そのフォルダごとコミットする", async () => {
  const { remote, workspace } = await setup({ "a.md": "a\n" });

  await workspace.createFile("xxx/bbb.md", "new\n");
  await workspace.flush();

  expect(remote.read("xxx/bbb.md")).toBe("new\n");
});

test("既存のファイルと同じ名前のフォルダの中には、ファイルを作れない", async () => {
  const { remote, workspace } = await setup({ "a.md": "a\n" });
  const commitsBefore = remote.log.length;

  await expect(workspace.createFile("a.md/b.md", "new\n")).rejects.toThrow(
    "a.md は既にファイルとして存在します",
  );
  await workspace.flush();

  expect(workspace.files.has("a.md/b.md")).toBe(false);
  expect(remote.log.length).toBe(commitsBefore);
});

test("取り込んだファイルには、そのpathを最後に変えたコミットの時刻を更新日時として入れる", async () => {
  const { remote, workspace } = await setup({ "a.md": "a\n", "b.md": "b\n" });
  const cloned = workspace.files.get("a.md")?.updatedAt;
  expect(cloned).toBeTypeOf("number");

  await remote.pushFromElsewhere({ "b.md": "b 2\n" });
  await workspace.sync();

  expect(workspace.files.get("a.md")?.updatedAt).toBe(cloned);
  expect(workspace.files.get("b.md")?.updatedAt).toBeGreaterThan(
    cloned ?? Number.POSITIVE_INFINITY,
  );
});

test("ローカルで編集したファイルは、編集した時刻を更新日時にする", async () => {
  const { workspace } = await setup({ "a.md": "a\n" });
  const before = Date.now();

  await workspace.writeText("a.md", "a 2\n");

  expect(workspace.files.get("a.md")?.updatedAt).toBeGreaterThanOrEqual(before);
});
