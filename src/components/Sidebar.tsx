import { useEffect, useMemo, useState } from "react";
import { basename, dirname } from "../lib/paths";
import type { SearchHit } from "../search/searchIndex";
import { navigate, retrySync, search, useApp } from "../state/app";
import type { Workspace } from "../sync/workspace";
import { isDirty } from "../types";
import { BrandLogo } from "./BrandLogo";
import { FileTree } from "./FileTree";
import { RepoIcon, SearchIcon } from "./icons";

export function Sidebar({ workspace }: { workspace: Workspace }) {
  const [query, setQuery] = useState("");
  const repo = workspace.meta.fullName;

  return (
    <aside className="sidebar">
      <div className="brand">
        <BrandLogo />
      </div>
      <button
        type="button"
        className="repo-switch"
        title="リポジトリを切り替える"
        onClick={() => navigate({ repo: null, path: null })}
      >
        <RepoIcon />
        <span className="repo-switch-name">{repo}</span>
      </button>
      <label className="search-box">
        <SearchIcon />
        <input
          type="search"
          placeholder="全文検索"
          aria-label="全文検索"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {query.trim() === "" ? (
        <FileTree workspace={workspace} />
      ) : (
        <SearchResults repo={repo} query={query} />
      )}
      <SyncFooter />
    </aside>
  );
}

function SearchResults({ repo, query }: { repo: string; query: string }) {
  const files = useApp((state) => state.files);
  const currentPath = useApp((state) => state.route.path);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [indexing, setIndexing] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filesは渡さないが、内容が変わったら検索し直す
  useEffect(() => {
    let stale = false;
    const searching = search.search(query);
    setIndexing(search.busy);
    void searching.then((found) => {
      if (stale) return;
      setHits(found);
      setIndexing(false);
    });
    return () => {
      stale = true;
    };
  }, [query, files]);

  return (
    <div className="search-results">
      <p className="search-count">
        {indexing
          ? "索引を作成中…"
          : hits === null
            ? ""
            : hits.length === 0
              ? "一致するファイルはありません"
              : `${hits.length} 件`}
      </p>
      {hits?.map((hit) => (
        <button
          type="button"
          key={hit.path}
          className={`search-hit ${hit.path === currentPath ? "is-current" : ""}`}
          onClick={() => navigate({ repo, path: hit.path })}
        >
          <span className="search-hit-name">{basename(hit.path)}</span>
          {dirname(hit.path) !== "" && (
            <span className="search-hit-dir">{dirname(hit.path)}</span>
          )}
          <span className="search-hit-snippet">
            {hit.snippet.map((part, index) =>
              part.match ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: 並びが変わらない断片
                <mark key={index}>{part.text}</mark>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: 並びが変わらない断片
                <span key={index}>{part.text}</span>
              ),
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

function SyncFooter() {
  const status = useApp((state) => state.status);
  const files = useApp((state) => state.files);
  const repo = useApp((state) => state.route.repo);
  const { pending, conflicts } = useMemo(() => {
    let pendingCount = 0;
    const conflictPaths: string[] = [];
    for (const file of files.values()) {
      if (file.conflict) conflictPaths.push(file.path);
      else if (isDirty(file)) pendingCount++;
    }
    return { pending: pendingCount, conflicts: conflictPaths };
  }, [files]);

  let tone = "ok";
  let text = pending > 0 ? `未コミット ${pending} 件` : "同期済み";
  let action: React.ReactNode = null;
  switch (status.phase) {
    case "cloning":
      tone = "busy";
      text = status.progress
        ? `取り込み中… ${status.progress.done} / ${status.progress.total}`
        : "取り込み中…";
      break;
    case "pulling":
      tone = "busy";
      text = "更新を取り込み中…";
      break;
    case "committing":
      tone = "busy";
      text = "コミット中…";
      break;
    case "offline":
      tone = "warn";
      text =
        pending > 0 ? `オフライン（未コミット ${pending} 件）` : "オフライン";
      break;
    case "unauthenticated":
      tone = "warn";
      text = "GitHub との連携が切れました";
      action = <a href="/api/auth/login">再連携</a>;
      break;
    case "tooLarge":
      tone = "warn";
      text = "リポジトリが大きすぎる為、同期を止めています";
      break;
    case "error":
      tone = "warn";
      text = status.message ?? "同期に失敗しました";
      action = (
        <button type="button" className="link-button" onClick={retrySync}>
          再試行
        </button>
      );
      break;
    default:
      if (pending > 0) tone = "pending";
  }

  return (
    <footer className="sync-footer">
      {conflicts.length > 0 && (
        <button
          type="button"
          className="sync-conflicts"
          onClick={() => navigate({ repo, path: conflicts[0] ?? null })}
        >
          競合 {conflicts.length} 件を確認
        </button>
      )}
      <div className="sync-line" role="status">
        <span className={`sync-dot sync-dot-${tone}`} />
        <span className="sync-text" title={text}>
          {text}
        </span>
        {action}
      </div>
    </footer>
  );
}
