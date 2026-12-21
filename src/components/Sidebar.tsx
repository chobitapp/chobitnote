import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { basename, dirname } from "../lib/paths";
import type { SearchHit } from "../search/searchIndex";
import { navigate, openToSide, retrySync, search, useApp } from "../state/app";
import { opensToSide, useUi } from "../state/ui";
import type { Workspace } from "../sync/workspace";
import { isDirty } from "../types";
import { BrandLogo } from "./BrandLogo";
import { FileTree } from "./FileTree";
import { RepoIcon, SearchIcon } from "./icons";
import { RecentFiles, SidebarViewSwitch } from "./RecentFiles";
import { SIDEBAR_ID } from "./TabBar";

export const SEARCH_INPUT_ID = "search-input";

const SEARCH_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform)
  ? "⌘K"
  : "Ctrl K";

export function Sidebar({
  workspace,
  shown,
  modal,
}: {
  workspace: Workspace;
  shown: boolean;
  /** 狭い画面で、本文に重ねた引き出しとして開いている */
  modal: boolean;
}) {
  const [query, setQuery] = useState("");
  const repo = workspace.meta.fullName;
  const newFileRequested = useUi((state) => state.newFileRequested);
  const view = useUi((state) => state.sidebarView);
  const asideRef = useRef<HTMLElement>(null);
  const resultsRef = useRef<HTMLUListElement>(null);

  // 新しいファイルの入力欄はファイル一覧に出すので、検索結果を出していたら一覧に戻す
  useEffect(() => {
    if (newFileRequested !== null) setQuery("");
  }, [newFileRequested]);

  // 引き出しを開いたら中へフォーカスを移し、閉じたら開くボタンへ戻す
  const wasModal = useRef(false);
  useEffect(() => {
    if (modal) {
      if (!asideRef.current?.contains(document.activeElement)) {
        asideRef.current?.focus();
      }
    } else if (wasModal.current) {
      // 閉じた引き出しや、消えた背景に残ったフォーカスは、じきにブラウザが外してしまう
      const active = document.activeElement;
      const lost =
        active === document.body ||
        asideRef.current?.contains(active) ||
        active?.classList.contains("sidebar-backdrop");
      if (lost) document.querySelector<HTMLElement>(".sidebar-toggle")?.focus();
    }
    wasModal.current = modal;
  }, [modal]);

  const hits = () => [
    ...(resultsRef.current?.querySelectorAll<HTMLElement>(".search-hit") ?? []),
  ];

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") {
      hits()[0]?.focus();
    } else if (event.key === "Enter") {
      const path = hits()[0]?.dataset.path;
      if (path === undefined) return;
      if (opensToSide(event)) openToSide(path);
      else navigate({ repo, path });
    } else if (event.key === "Escape" && query !== "") {
      // 引き出しを閉じる Escape より先に、検索を取り消す
      event.stopPropagation();
      setQuery("");
    } else {
      return;
    }
    event.preventDefault();
  };

  const onResultsKeyDown = (event: KeyboardEvent) => {
    const all = hits();
    const index = all.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    if (event.key === "ArrowDown") {
      all[index + 1]?.focus();
    } else if (event.key === "ArrowUp") {
      (all[index - 1] ?? document.getElementById(SEARCH_INPUT_ID))?.focus();
    } else if (event.key === "Enter" && opensToSide(event)) {
      openToSide(all[index]?.dataset.path ?? "");
    } else {
      return;
    }
    event.preventDefault();
  };

  return (
    <aside
      className="sidebar"
      id={SIDEBAR_ID}
      ref={asideRef}
      aria-label="サイドバー"
      tabIndex={-1}
      inert={!shown}
      onKeyDown={(event) => {
        if (modal && event.key === "Escape") {
          useUi.setState({ drawerOpen: false });
        }
      }}
    >
      <div className="brand">
        <BrandLogo />
      </div>
      <button
        type="button"
        className="repo-switch"
        title="リポジトリを切り替える"
        aria-label={`リポジトリを切り替える（現在: ${repo}）`}
        onClick={() => navigate({ repo: null, path: null })}
      >
        <RepoIcon />
        <span className="repo-switch-name">{repo}</span>
      </button>
      <search className="search-box">
        <SearchIcon />
        <input
          type="search"
          id={SEARCH_INPUT_ID}
          placeholder="全文検索"
          aria-label="全文検索"
          aria-keyshortcuts="Meta+K Control+K"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
        />
        {query === "" && (
          <span className="search-shortcut" aria-hidden="true">
            {SEARCH_SHORTCUT}
          </span>
        )}
      </search>
      {query.trim() === "" ? (
        view === "recent" ? (
          <RecentFiles repo={repo} />
        ) : (
          <FileTree workspace={workspace} viewSwitch={<SidebarViewSwitch />} />
        )
      ) : (
        <SearchResults
          repo={repo}
          query={query}
          listRef={resultsRef}
          onKeyDown={onResultsKeyDown}
        />
      )}
      <SyncFooter />
    </aside>
  );
}

function SearchResults({
  repo,
  query,
  listRef,
  onKeyDown,
}: {
  repo: string;
  query: string;
  listRef: React.RefObject<HTMLUListElement | null>;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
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
      <p className="search-count" role="status">
        {indexing
          ? "索引を作成中…"
          : hits === null
            ? ""
            : hits.length === 0
              ? "一致するファイルはありません"
              : `${hits.length} 件`}
      </p>
      {/* 中のボタンの間を、上下キーで移れるようにする */}
      <ul className="search-list" ref={listRef} onKeyDown={onKeyDown}>
        {hits?.map((hit) => (
          <li key={hit.path}>
            <button
              type="button"
              className={`search-hit ${hit.path === currentPath ? "is-current" : ""}`}
              aria-current={hit.path === currentPath ? "page" : undefined}
              data-path={hit.path}
              onClick={(event) => {
                if (opensToSide(event)) openToSide(hit.path);
                else navigate({ repo, path: hit.path });
              }}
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
          </li>
        ))}
      </ul>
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
  // 読み上げには進み具合の数字を含めず、取り込みの間じゅう読み上げが続かないようにする
  let spoken: string | null = null;
  let action: React.ReactNode = null;
  switch (status.phase) {
    case "cloning":
      tone = "busy";
      text = status.progress
        ? `取り込み中… ${status.progress.done} / ${status.progress.total}`
        : "取り込み中…";
      spoken = "取り込み中…";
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
      <div className="sync-line">
        {/* keyを変えて作り直し、状態が変わった事を小さな動きで知らせる */}
        <span key={tone} className={`sync-dot sync-dot-${tone}`} />
        <span className="sync-text" title={text} aria-hidden="true">
          {text}
        </span>
        <span className="visually-hidden" role="status">
          {spoken ?? text}
        </span>
        {action}
      </div>
    </footer>
  );
}
