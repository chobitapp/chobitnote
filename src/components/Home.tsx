import { useEffect, useState } from "react";
import { UnauthenticatedError } from "../github/client";
import {
  attempt,
  forgetRepo,
  listRemoteRepos,
  logout,
  navigate,
  useApp,
} from "../state/app";
import { confirmAction } from "../state/ui";
import type { RepoSummary } from "../types";
import { BrandLogo } from "./BrandLogo";

export function Home() {
  const auth = useApp((state) => state.auth);
  const user = useApp((state) => state.user);
  const localRepos = useApp((state) => state.localRepos);
  const authError = new URLSearchParams(location.search).has("auth_error");

  return (
    <main className="home">
      <header className="home-header">
        <h1>
          <BrandLogo size="large" />
        </h1>
        <p>GitHub リポジトリを、そのままノートにする Markdown エディタ</p>
      </header>

      {authError && (
        <p className="home-error" role="alert">
          GitHub との連携に失敗しました。もう一度お試しください。
        </p>
      )}

      {auth === "in" ? (
        <RemoteRepos localNames={localRepos.map((repo) => repo.fullName)} />
      ) : (
        <section className="home-card">
          <ul className="home-points">
            <li>会員登録は不要。GitHub のリポジトリを連携するだけで使えます</li>
            <li>
              記法を意識せず、見たまま編集。Mermaid の図もその場で表示します
            </li>
            <li>
              編集は自動でコミット。文書はブラウザに保存され、全文検索できます
            </li>
          </ul>
          <a className="button-primary" href="/api/auth/login">
            GitHub と連携する
          </a>
        </section>
      )}

      {auth !== "in" && localRepos.length > 0 && (
        <section className="home-card">
          <h2>このブラウザに取り込み済みのリポジトリ</h2>
          <ul className="repo-list">
            {localRepos.map((repo) => (
              <li key={repo.fullName}>
                <button
                  type="button"
                  className="repo-item"
                  onClick={() => navigate({ repo: repo.fullName, path: null })}
                >
                  <span className="repo-item-name">{repo.fullName}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {auth === "in" && (
        <footer className="home-footer">
          {user && <span>{user.login} として連携中</span>}
          <a href="/api/auth/install">連携するリポジトリを追加・変更</a>
          <button
            type="button"
            className="link-button"
            onClick={() => void attempt(logout)}
          >
            連携を解除
          </button>
        </footer>
      )}
    </main>
  );
}

function RemoteRepos({ localNames }: { localNames: string[] }) {
  const [repos, setRepos] = useState<RepoSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listRemoteRepos()
      .then((list) => {
        if (active) setRepos(list);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        if (cause instanceof UnauthenticatedError) {
          useApp.setState({ auth: "out", user: null });
        } else {
          setError("リポジトリ一覧を取得できませんでした。");
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <section className="home-card">
        <p className="home-error" role="alert">
          {error}
        </p>
        {localNames.length > 0 && (
          <ul className="repo-list">
            {localNames.map((name) => (
              <li key={name}>
                <button
                  type="button"
                  className="repo-item"
                  onClick={() => navigate({ repo: name, path: null })}
                >
                  <span className="repo-item-name">{name}</span>
                  <span className="badge badge-quiet">取り込み済み</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  if (!repos) {
    return (
      <section className="home-card">
        <p className="visually-hidden" role="status">
          リポジトリ一覧を読み込み中…
        </p>
        <div className="skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </section>
    );
  }
  if (repos.length === 0) {
    return (
      <section className="home-card">
        <p>
          連携しているリポジトリがありません。chobitnote の GitHub App
          をインストールし、ノートとして使うリポジトリを選んでください。
        </p>
        <a className="button-primary" href="/api/auth/install">
          リポジトリを選ぶ
        </a>
      </section>
    );
  }
  return (
    <section className="home-card">
      <h2>リポジトリを開く</h2>
      <ul className="repo-list">
        {repos.map((repo) => {
          const isLocal = localNames.includes(repo.fullName);
          return (
            <li key={repo.fullName}>
              <button
                type="button"
                className="repo-item"
                onClick={() => navigate({ repo: repo.fullName, path: null })}
              >
                <span className="repo-item-name">{repo.fullName}</span>
                {repo.private && (
                  <span className="badge badge-quiet">Private</span>
                )}
                {isLocal && (
                  <span className="badge badge-quiet">取り込み済み</span>
                )}
                {repo.description && (
                  <span className="repo-item-description">
                    {repo.description}
                  </span>
                )}
              </button>
              {isLocal && (
                <button
                  type="button"
                  className="link-button repo-forget"
                  title="このブラウザに保存したコピーを消す。GitHub 上のリポジトリは消えない"
                  aria-label={`${repo.fullName} のコピーを消す`}
                  onClick={() =>
                    void attempt(async () => {
                      const confirmed = await confirmAction({
                        title: "ブラウザのコピーを消しますか？",
                        message: `${repo.fullName} のコピーをこのブラウザから消します。未コミットの変更があれば失われます。GitHub 上のリポジトリは消えません。`,
                        confirmLabel: "コピーを消す",
                      });
                      if (confirmed) await forgetRepo(repo.fullName);
                    })
                  }
                >
                  コピーを消す
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
