import { base64ToBytes } from "../lib/gitSha";
import type { RepoSummary, UserInfo } from "../types";

const API = "https://api.github.com";
const BLOB_BATCH_SIZE = 40;
const BLOB_CONCURRENCY = 4;
const HISTORY_BATCH_SIZE = 50;

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

/** 認証が切れていて、GitHubとの連携をやり直す必要がある */
export class UnauthenticatedError extends Error {
  constructor() {
    super("GitHub との連携が必要です");
    this.name = "UnauthenticatedError";
  }
}

export interface TokenSource {
  getToken(): Promise<string>;
  invalidate(): void;
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  sha: string;
  size?: number;
}

export interface TreeChange {
  path: string;
  mode: string;
  /** 新しい内容。shaと排他 */
  content?: string;
  /** 既存blobのsha。nullは削除 */
  sha?: string | null;
}

export interface Installation {
  id: number;
  account: string;
}

export class GitHubClient {
  constructor(
    private readonly tokens: TokenSource,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    retried = false,
  ): Promise<T> {
    const token = await this.tokens.getToken();
    const response = await this.fetchImpl(
      path.startsWith("http") ? path : API + path,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
      },
    );
    if (response.status === 401) {
      this.tokens.invalidate();
      if (!retried) return this.request(method, path, body, true);
      throw new UnauthenticatedError();
    }
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as {
        message?: string;
      } | null;
      throw new GitHubError(
        response.status,
        detail?.message ?? `GitHub API ${response.status}`,
      );
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private async paginate<T>(
    path: string,
    pick: (page: unknown) => T[],
  ): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const separator = path.includes("?") ? "&" : "?";
      const data = await this.request<unknown>(
        "GET",
        `${path}${separator}per_page=100&page=${page}`,
      );
      const chunk = pick(data);
      items.push(...chunk);
      if (chunk.length < 100) return items;
    }
  }

  async getUser(): Promise<UserInfo> {
    const user = await this.request<{ login: string; avatar_url: string }>(
      "GET",
      "/user",
    );
    return { login: user.login, avatarUrl: user.avatar_url };
  }

  async listInstallations(): Promise<Installation[]> {
    return this.paginate("/user/installations", (page) =>
      (
        page as { installations: { id: number; account: { login: string } }[] }
      ).installations.map((item) => ({
        id: item.id,
        account: item.account.login,
      })),
    );
  }

  async listInstallationRepos(installationId: number): Promise<RepoSummary[]> {
    return this.paginate(
      `/user/installations/${installationId}/repositories`,
      (page) =>
        (page as { repositories: RawRepo[] }).repositories.map(toRepoSummary),
    );
  }

  async getRepo(fullName: string): Promise<RepoSummary> {
    return toRepoSummary(
      await this.request<RawRepo>("GET", `/repos/${fullName}`),
    );
  }

  /** ブランチの先頭を返す。コミットが1つも無いリポジトリではnull */
  async getHead(
    fullName: string,
    branch: string,
  ): Promise<{ commitSha: string; treeSha: string } | null> {
    try {
      const data = await this.request<{
        commit: { sha: string; commit: { tree: { sha: string } } };
      }>("GET", `/repos/${fullName}/branches/${encodeURIComponent(branch)}`);
      return {
        commitSha: data.commit.sha,
        treeSha: data.commit.commit.tree.sha,
      };
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return null;
      throw error;
    }
  }

  async getTree(
    fullName: string,
    treeSha: string,
  ): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
    const data = await this.request<{ tree: TreeEntry[]; truncated: boolean }>(
      "GET",
      `/repos/${fullName}/git/trees/${treeSha}?recursive=1`,
    );
    return { entries: data.tree, truncated: data.truncated };
  }

  /** blobをテキストとして読む。バイナリはnullを返す */
  async getBlobTexts(
    fullName: string,
    shas: string[],
    onProgress?: (done: number) => void,
  ): Promise<Map<string, string | null>> {
    const unique = [...new Set(shas)];
    const result = new Map<string, string | null>();
    const batches: string[][] = [];
    for (let i = 0; i < unique.length; i += BLOB_BATCH_SIZE) {
      batches.push(unique.slice(i, i + BLOB_BATCH_SIZE));
    }
    let next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        if (!batch) return;
        const texts = await this.getBlobTextBatch(fullName, batch);
        for (const [sha, text] of texts) result.set(sha, text);
        onProgress?.(result.size);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(BLOB_CONCURRENCY, batches.length) },
        worker,
      ),
    );
    return result;
  }

  // RESTはblob 1つにつき1リクエスト要るので、GraphQLのaliasで複数をまとめて取る
  private async getBlobTextBatch(
    fullName: string,
    shas: string[],
  ): Promise<Map<string, string | null>> {
    const [owner, name] = fullName.split("/");
    const fields = shas
      .map(
        (sha, index) =>
          `b${index}: object(oid: "${sha}") { ... on Blob { text isBinary isTruncated } }`,
      )
      .join("\n");
    const data = await this.request<{
      data?: {
        repository: Record<
          string,
          {
            text: string | null;
            isBinary: boolean | null;
            isTruncated: boolean;
          } | null
        >;
      };
      errors?: { message: string }[];
    }>("POST", "/graphql", {
      query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {\n${fields}\n} }`,
      variables: { owner, name },
    });
    if (!data.data) {
      throw new GitHubError(
        502,
        data.errors?.[0]?.message ?? "GraphQL の応答が不正です",
      );
    }
    const result = new Map<string, string | null>();
    for (const [index, sha] of shas.entries()) {
      const blob = data.data.repository[`b${index}`];
      if (!blob || blob.isBinary) {
        result.set(sha, null);
      } else if (blob.isTruncated || blob.text === null) {
        result.set(sha, await this.getBlobTextViaRest(fullName, sha));
      } else {
        result.set(sha, blob.text);
      }
    }
    return result;
  }

  /** commitShaから辿って、各pathを最後に変えたコミットの時刻（ms）を返す。辿れないpathは結果に含めない */
  async getLastCommitTimes(
    fullName: string,
    commitSha: string,
    paths: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    const batches: string[][] = [];
    for (let i = 0; i < paths.length; i += HISTORY_BATCH_SIZE) {
      batches.push(paths.slice(i, i + HISTORY_BATCH_SIZE));
    }
    let next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const batch = batches[next++];
        if (!batch) return;
        const times = await this.getLastCommitTimeBatch(
          fullName,
          commitSha,
          batch,
        );
        for (const [path, time] of times) result.set(path, time);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(BLOB_CONCURRENCY, batches.length) },
        worker,
      ),
    );
    return result;
  }

  // RESTのコミット一覧は変更したpathを含まないので、GraphQLのhistoryをpathごとにaliasでまとめて引く
  private async getLastCommitTimeBatch(
    fullName: string,
    commitSha: string,
    paths: string[],
  ): Promise<Map<string, number>> {
    const [owner, name] = fullName.split("/");
    const fields = paths
      .map(
        (path, index) =>
          `h${index}: history(first: 1, path: ${JSON.stringify(path)}) { nodes { committedDate } }`,
      )
      .join("\n");
    const data = await this.request<{
      data?: {
        repository: {
          object: Record<
            string,
            { nodes: { committedDate: string }[] } | null
          > | null;
        };
      };
      errors?: { message: string }[];
    }>("POST", "/graphql", {
      query: `query($owner: String!, $name: String!, $oid: GitObjectID!) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit {\n${fields}\n} } } }`,
      variables: { owner, name, oid: commitSha },
    });
    if (!data.data) {
      throw new GitHubError(
        502,
        data.errors?.[0]?.message ?? "GraphQL の応答が不正です",
      );
    }
    const result = new Map<string, number>();
    const commit = data.data.repository.object;
    for (const [index, path] of paths.entries()) {
      const date = commit?.[`h${index}`]?.nodes[0]?.committedDate;
      const time = date ? Date.parse(date) : Number.NaN;
      if (!Number.isNaN(time)) result.set(path, time);
    }
    return result;
  }

  private async getBlobTextViaRest(
    fullName: string,
    sha: string,
  ): Promise<string | null> {
    const bytes = await this.getBlobBytes(fullName, sha);
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }

  async getBlobBytes(fullName: string, sha: string): Promise<Uint8Array> {
    const data = await this.request<{ content: string }>(
      "GET",
      `/repos/${fullName}/git/blobs/${sha}`,
    );
    return base64ToBytes(data.content);
  }

  async createBlob(fullName: string, base64: string): Promise<string> {
    const data = await this.request<{ sha: string }>(
      "POST",
      `/repos/${fullName}/git/blobs`,
      { content: base64, encoding: "base64" },
    );
    return data.sha;
  }

  async createTree(
    fullName: string,
    baseTree: string,
    changes: TreeChange[],
  ): Promise<string> {
    const data = await this.request<{ sha: string }>(
      "POST",
      `/repos/${fullName}/git/trees`,
      {
        base_tree: baseTree,
        tree: changes.map((change) => ({ ...change, type: "blob" })),
      },
    );
    return data.sha;
  }

  async createCommit(
    fullName: string,
    message: string,
    treeSha: string,
    parentSha: string,
  ): Promise<string> {
    const data = await this.request<{ sha: string }>(
      "POST",
      `/repos/${fullName}/git/commits`,
      { message, tree: treeSha, parents: [parentSha] },
    );
    return data.sha;
  }

  /** ブランチをcommitShaに進める。fast-forwardにならない時はfalse */
  async advanceBranch(
    fullName: string,
    branch: string,
    commitSha: string,
  ): Promise<boolean> {
    try {
      await this.request(
        "PATCH",
        `/repos/${fullName}/git/refs/heads/${branch}`,
        { sha: commitSha, force: false },
      );
      return true;
    } catch (error) {
      if (error instanceof GitHubError && error.status === 422) return false;
      throw error;
    }
  }

  /** コミットが1つも無いリポジトリに最初のファイルを置く。Git Data APIは空のリポジトリで使えない */
  async createFirstFile(
    fullName: string,
    path: string,
    base64: string,
    message: string,
  ): Promise<void> {
    await this.request(
      "PUT",
      `/repos/${fullName}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
      { message, content: base64 },
    );
  }
}

interface RawRepo {
  full_name: string;
  private: boolean;
  default_branch: string;
  description: string | null;
  pushed_at: string | null;
}

function toRepoSummary(repo: RawRepo): RepoSummary {
  return {
    fullName: repo.full_name,
    private: repo.private,
    defaultBranch: repo.default_branch,
    description: repo.description,
    pushedAt: repo.pushed_at,
  };
}
