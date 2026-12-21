import { useEffect } from "react";
import { flushSync } from "react-dom";
import { AskClaudeDialog } from "./components/AskClaudeDialog";
import { BrandLogo } from "./components/BrandLogo";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { EditorArea } from "./components/EditorArea";
import { Home } from "./components/Home";
import { CloseIcon } from "./components/icons";
import { SEARCH_INPUT_ID, Sidebar } from "./components/Sidebar";
import { basename, dirname } from "./lib/paths";
import { usePresence } from "./lib/usePresence";
import { dismissToast, navigate, useApp } from "./state/app";
import {
  handleSplitShortcut,
  isNewFileShortcut,
  requestNewFile,
  revealSidebar,
  toggleSidebar,
  useNarrow,
  useSidebarShown,
  useUi,
} from "./state/ui";

const MAIN_ID = "main";

export function App() {
  const booting = useApp((state) => state.booting);
  const repo = useApp((state) => state.route.repo);
  const path = useApp((state) => state.route.path);
  const toast = usePresence(
    useApp((state) => state.toast),
    160,
  );

  // ブラウザのタブや履歴で、どの文書かを見分けられるようにする
  useEffect(() => {
    document.title = [path && basename(path), repo, "chobitnote"]
      .filter(Boolean)
      .join(" - ");
  }, [repo, path]);

  return (
    <>
      {booting ? (
        <div className="splash" role="status">
          読み込み中…
        </div>
      ) : repo ? (
        <RepoView />
      ) : (
        <Home />
      )}
      <ConfirmDialog />
      <AskClaudeDialog />
      {toast.shown && (
        <div
          className={`toast ${toast.leaving ? "is-leaving" : ""}`}
          role="alert"
        >
          <span>{toast.shown}</span>
          <button
            type="button"
            className="toast-close icon-button"
            aria-label="通知を閉じる"
            onClick={dismissToast}
          >
            <CloseIcon />
          </button>
        </div>
      )}
    </>
  );
}

/**
 * ショートカットで作る新しいファイルの置き場所。ファイル一覧の行にフォーカスがあればその階層、
 * それ以外の所では開いているファイルと同じ階層にする
 */
function newFileParent(): string {
  const item = document.activeElement?.closest<HTMLElement>(
    "[role=treeitem][data-path]",
  );
  if (item?.dataset.path !== undefined) {
    const path = item.dataset.path;
    // フォルダの行にはaria-expandedがある。フォルダならその中、ファイルなら同じフォルダに作る
    return item.hasAttribute("aria-expanded") ? path : dirname(path);
  }
  const current = useApp.getState().route.path;
  return current ? dirname(current) : "";
}

function RepoView() {
  const workspace = useApp((state) => state.workspace);
  const blocked = useApp((state) => state.blocked);
  const repoError = useApp((state) => state.repoError);
  const auth = useApp((state) => state.auth);
  const status = useApp((state) => state.status);
  const narrow = useNarrow();
  const sidebarShown = useSidebarShown();
  const drawerOpen = narrow && sidebarShown;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isNewFileShortcut(event)) {
        event.preventDefault();
        requestNewFile(newFileParent());
        return;
      }
      if (handleSplitShortcut(event)) {
        event.preventDefault();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key === "k") {
        event.preventDefault();
        // 隠れていたサイドバーを操作できる状態にしてから、検索欄へ移る
        flushSync(revealSidebar);
        const input = document.getElementById(SEARCH_INPUT_ID);
        if (!(input instanceof HTMLInputElement)) return;
        input.focus();
        input.select();
      } else if (event.key === "\\") {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 取り込み済みのコピーがある時は、未コミットの変更を読めるよう画面は開いたままにする
  const tooLarge =
    workspace && status.phase === "tooLarge" && !workspace.isCloned
      ? `${status.message}。`
      : null;

  if (!workspace || tooLarge) {
    const opening = !blocked && !tooLarge && !repoError;
    return (
      <main className="notice">
        <h1>
          <BrandLogo size="large" />
        </h1>
        <p role={opening ? "status" : "alert"}>
          {blocked
            ? "このリポジトリは別のタブで開いています。編集内容の食い違いを防ぐ為、同時に開けるのは1つのタブだけです。"
            : (tooLarge ?? repoError ?? "リポジトリを開いています…")}
        </p>
        <div className="notice-actions">
          {blocked && (
            <button type="button" onClick={() => location.reload()}>
              再読み込み
            </button>
          )}
          {repoError && auth !== "in" && (
            <a className="button-primary" href="/api/auth/login">
              GitHub と連携する
            </a>
          )}
          <button
            type="button"
            onClick={() => navigate({ repo: null, path: null })}
          >
            リポジトリ一覧へ
          </button>
        </div>
      </main>
    );
  }

  return (
    <div
      className={[
        "layout",
        drawerOpen ? "is-drawer-open" : "",
        !narrow && !sidebarShown ? "is-sidebar-hidden" : "",
      ].join(" ")}
    >
      <a
        className="skip-link"
        href={`#${MAIN_ID}`}
        onClick={(event) => {
          event.preventDefault();
          document.getElementById(MAIN_ID)?.focus();
        }}
      >
        本文へ移動
      </a>
      <Sidebar workspace={workspace} shown={sidebarShown} modal={drawerOpen} />
      <button
        type="button"
        className="sidebar-backdrop"
        tabIndex={-1}
        aria-label="サイドバーを閉じる"
        onClick={() => useUi.setState({ drawerOpen: false })}
      />
      {/* 引き出しを開いている間は、背後の本文を操作させない */}
      <main className="main" id={MAIN_ID} tabIndex={-1} inert={drawerOpen}>
        <EditorArea workspace={workspace} />
      </main>
    </div>
  );
}
