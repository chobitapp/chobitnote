import { base64ToBytes, bytesToBase64, gitBlobSha } from "../lib/gitSha";

interface FakeCommit {
  tree: string;
  parents: string[];
  message: string;
  /** ISO 8601。日時を持たない古い保存データでは無い */
  date?: string;
}

type FlatTree = Record<string, { sha: string; mode: string }>;

export interface FakeState {
  blobs: Record<string, string>;
  trees: Record<string, FlatTree>;
  commits: Record<string, FakeCommit>;
  head: string;
}

/** 開発とテストでGitHub APIの代わりに使う、メモリ上の1リポジトリ。Workspaceが呼ぶendpointだけを実装する */
export class FakeGitHub {
  readonly fullName = "demo/notes";
  readonly branch = "main";
  private state: FakeState = { blobs: {}, trees: {}, commits: {}, head: "" };
  onChange?: (state: FakeState) => void;
  /** tree APIが1回で返すエントリ数の上限。超えた分は返さず、truncatedを立てる */
  treeLimit = Number.POSITIVE_INFINITY;

  static async create(
    files: Record<string, string>,
    saved?: FakeState,
  ): Promise<FakeGitHub> {
    const fake = new FakeGitHub();
    if (saved) {
      fake.state = saved;
    } else {
      const tree: FlatTree = {};
      for (const [path, text] of Object.entries(files)) {
        tree[path] = { sha: await fake.putBlob(text), mode: "100644" };
      }
      const treeSha = await fake.putTree(tree);
      fake.state.head = await fake.putCommit({
        tree: treeSha,
        parents: [],
        message: "initial",
        date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    }
    return fake;
  }

  get log(): FakeCommit[] {
    const result: FakeCommit[] = [];
    let sha: string | undefined = this.state.head;
    while (sha) {
      const commit: FakeCommit | undefined = this.state.commits[sha];
      if (!commit) break;
      result.push(commit);
      sha = commit.parents[0];
    }
    return result;
  }

  /** 先頭コミットでのpathの内容。無ければnull */
  read(path: string): string | null {
    const entry = this.headTree()[path];
    if (!entry) return null;
    const base64 = this.state.blobs[entry.sha];
    return base64 === undefined
      ? null
      : new TextDecoder().decode(base64ToBytes(base64));
  }

  /** 他の端末からのpushを模して、先頭にコミットを積む。textがnullなら削除 */
  async pushFromElsewhere(
    changes: Record<string, string | null>,
    message = "external change",
  ): Promise<void> {
    const tree = { ...this.headTree() };
    for (const [path, text] of Object.entries(changes)) {
      if (text === null) delete tree[path];
      else tree[path] = { sha: await this.putBlob(text), mode: "100644" };
    }
    this.state.head = await this.putCommit({
      tree: await this.putTree(tree),
      parents: [this.state.head],
      message,
    });
    this.onChange?.(this.state);
  }

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const result = await this.route(method, url, body);
    if (method !== "GET") this.onChange?.(this.state);
    return result;
  };

  // biome-ignore lint/suspicious/noExplicitAny: endpointごとに形が違うリクエストbodyを、そのまま受ける
  private async route(method: string, url: URL, body: any): Promise<Response> {
    const path = url.pathname;
    const repo = `/repos/${this.fullName}`;
    if (method === "GET" && path === "/user") {
      return json({ login: "demo", avatar_url: "" });
    }
    if (method === "GET" && path === "/user/installations") {
      return json({ installations: [{ id: 1, account: { login: "demo" } }] });
    }
    if (method === "GET" && path === "/user/installations/1/repositories") {
      return json({ repositories: [this.repoJson()] });
    }
    if (method === "GET" && path === repo) {
      return json(this.repoJson());
    }
    if (method === "GET" && path === `${repo}/branches/${this.branch}`) {
      const commit = this.state.commits[this.state.head];
      if (!commit) return json({ message: "Branch not found" }, 404);
      return json({
        commit: {
          sha: this.state.head,
          commit: { tree: { sha: commit.tree } },
        },
      });
    }
    if (method === "GET" && path.startsWith(`${repo}/git/trees/`)) {
      const tree = this.state.trees[path.slice(`${repo}/git/trees/`.length)];
      if (!tree) return json({ message: "Not Found" }, 404);
      const entries = Object.entries(tree);
      return json({
        truncated: entries.length > this.treeLimit,
        tree: entries.slice(0, this.treeLimit).map(([entryPath, entry]) => ({
          path: entryPath,
          type: "blob",
          ...entry,
        })),
      });
    }
    if (method === "GET" && path.startsWith(`${repo}/git/blobs/`)) {
      const content = this.state.blobs[path.slice(`${repo}/git/blobs/`.length)];
      if (content === undefined) return json({ message: "Not Found" }, 404);
      return json({ content, encoding: "base64" });
    }
    if (method === "POST" && path === `${repo}/git/blobs`) {
      const bytes = base64ToBytes(body.content);
      const sha = await gitBlobSha(bytes);
      this.state.blobs[sha] = bytesToBase64(bytes);
      return json({ sha }, 201);
    }
    if (method === "POST" && path === `${repo}/git/trees`) {
      const base = this.state.trees[body.base_tree];
      if (!base) return json({ message: "base_tree not found" }, 422);
      const tree = { ...base };
      for (const change of body.tree) {
        if (change.content !== undefined) {
          tree[change.path] = {
            sha: await this.putBlob(change.content),
            mode: change.mode,
          };
        } else if (change.sha === null) {
          if (!tree[change.path])
            return json({ message: "GitRPC::BadObjectState" }, 422);
          delete tree[change.path];
        } else {
          if (this.state.blobs[change.sha] === undefined) {
            return json({ message: "tree.sha is not a valid blob" }, 422);
          }
          tree[change.path] = { sha: change.sha, mode: change.mode };
        }
      }
      return json({ sha: await this.putTree(tree) }, 201);
    }
    if (method === "POST" && path === `${repo}/git/commits`) {
      const sha = await this.putCommit({
        tree: body.tree,
        parents: body.parents,
        message: body.message,
      });
      return json({ sha }, 201);
    }
    if (
      method === "PATCH" &&
      path === `${repo}/git/refs/heads/${this.branch}`
    ) {
      const commit = this.state.commits[body.sha];
      if (!commit?.parents.includes(this.state.head)) {
        return json({ message: "Update is not a fast forward" }, 422);
      }
      this.state.head = body.sha;
      return json({ object: { sha: body.sha } });
    }
    if (method === "POST" && path === "/graphql" && body.variables?.oid) {
      const object: Record<string, unknown> = {};
      const pattern = /(\w+): history\(first: 1, path: ("(?:[^"\\]|\\.)*")\)/g;
      for (const match of String(body.query).matchAll(pattern)) {
        const [, alias, quoted] = match;
        if (!alias || !quoted) continue;
        const date = this.lastChange(
          body.variables.oid,
          JSON.parse(quoted),
        )?.date;
        object[alias] = { nodes: date ? [{ committedDate: date }] : [] };
      }
      return json({ data: { repository: { object } } });
    }
    if (method === "POST" && path === "/graphql") {
      const repository: Record<string, unknown> = {};
      const pattern = /(\w+): object\(oid: "([0-9a-f]+)"\)/g;
      for (const match of String(body.query).matchAll(pattern)) {
        const [, alias, sha] = match;
        const base64 = sha ? this.state.blobs[sha] : undefined;
        if (!alias || base64 === undefined) continue;
        let text: string | null = null;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(
            base64ToBytes(base64),
          );
        } catch {}
        repository[alias] = {
          text,
          isBinary: text === null,
          isTruncated: false,
        };
      }
      return json({ data: { repository } });
    }
    return json({ message: `fake: ${method} ${path} は未実装` }, 404);
  }

  private repoJson() {
    return {
      full_name: this.fullName,
      private: true,
      default_branch: this.branch,
      description: "開発用のデモリポジトリ",
      pushed_at: null,
    };
  }

  /** commitShaから最初の親を辿り、pathの内容を最後に変えたコミットを返す */
  private lastChange(commitSha: string, path: string): FakeCommit | undefined {
    let commit = this.state.commits[commitSha];
    while (commit) {
      const parent = commit.parents[0]
        ? this.state.commits[commit.parents[0]]
        : undefined;
      const blob = this.state.trees[commit.tree]?.[path]?.sha;
      const parentBlob = parent
        ? this.state.trees[parent.tree]?.[path]?.sha
        : undefined;
      if (blob !== parentBlob) return blob === undefined ? undefined : commit;
      commit = parent;
    }
    return undefined;
  }

  private headTree(): FlatTree {
    const commit = this.state.commits[this.state.head];
    return (commit && this.state.trees[commit.tree]) || {};
  }

  private async putBlob(text: string): Promise<string> {
    const bytes = new TextEncoder().encode(text);
    const sha = await gitBlobSha(bytes);
    this.state.blobs[sha] = bytesToBase64(bytes);
    return sha;
  }

  private async putTree(tree: FlatTree): Promise<string> {
    const sorted = Object.fromEntries(
      Object.entries(tree).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    const sha = await gitBlobSha(`tree ${JSON.stringify(sorted)}`);
    this.state.trees[sha] = sorted;
    return sha;
  }

  private async putCommit(input: FakeCommit): Promise<string> {
    const commit = { ...input, date: input.date ?? new Date().toISOString() };
    const sha = await gitBlobSha(`commit ${JSON.stringify(commit)}`);
    this.state.commits[sha] = commit;
    return sha;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
