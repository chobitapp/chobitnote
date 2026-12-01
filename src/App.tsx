import { useState } from "react";
import { EditorPane } from "./components/EditorPane";
import { Home } from "./components/Home";
import { MenuIcon } from "./components/icons";
import { Sidebar } from "./components/Sidebar";
import { navigate, useApp } from "./state/app";

export function App() {
  const booting = useApp((state) => state.booting);
  const repo = useApp((state) => state.route.repo);
  const toast = useApp((state) => state.toast);

  return (
    <>
      {booting ? (
        <div className="splash">読み込み中…</div>
      ) : repo ? (
        <RepoView />
      ) : (
        <Home />
      )}
      {toast && (
        <div className="toast" role="alert">
          {toast}
        </div>
      )}
    </>
  );
}

function RepoView() {
  const workspace = useApp((state) => state.workspace);
  const blocked = useApp((state) => state.blocked);
  const repoError = useApp((state) => state.repoError);
  const auth = useApp((state) => state.auth);
  const status = useApp((state) => state.status);
  const path = useApp((state) => state.route.path);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [seenPath, setSeenPath] = useState(path);
  if (seenPath !== path) {
    setSeenPath(path);
    setSidebarOpen(false);
  }

  // 取り込み済みのコピーがある時は、未コミットの変更を読めるよう画面は開いたままにする
  const tooLarge =
    workspace && status.phase === "tooLarge" && !workspace.isCloned
      ? `${status.message}。`
      : null;

  if (!workspace || tooLarge) {
    return (
      <div className="notice">
        <h1>chobitnote</h1>
        <p>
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
      </div>
    );
  }

  return (
    <div className={`layout ${sidebarOpen ? "is-sidebar-open" : ""}`}>
      <Sidebar workspace={workspace} />
      <button
        type="button"
        className="sidebar-backdrop"
        aria-label="サイドバーを閉じる"
        onClick={() => setSidebarOpen(false)}
      />
      <main className="main">
        <button
          type="button"
          className="sidebar-toggle icon-button"
          aria-label="サイドバーを開く"
          onClick={() => setSidebarOpen(true)}
        >
          <MenuIcon />
        </button>
        <EditorPane workspace={workspace} />
      </main>
    </div>
  );
}
