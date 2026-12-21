import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { basename, dirname, isTextPath } from "../lib/paths";
import { formatDateTime, formatRelativeTime } from "../lib/relativeTime";
import { navigate, openToSide, useApp } from "../state/app";
import {
  opensToSide,
  type SidebarView,
  setSidebarView,
  useUi,
} from "../state/ui";
import { isDeleted } from "../types";

const RECENT_LIMIT = 50;
const CLOCK_TICK_MS = 60 * 1000;

const VIEWS: { view: SidebarView; label: string }[] = [
  { view: "tree", label: "ファイル" },
  { view: "recent", label: "最近更新" },
];

/** サイドバーで、ファイルのツリーと最近更新したファイルを切り替える */
export function SidebarViewSwitch() {
  const current = useUi((state) => state.sidebarView);
  return (
    <fieldset className="view-switch">
      <legend className="visually-hidden">ファイルの表示</legend>
      {VIEWS.map(({ view, label }) => (
        <button
          key={view}
          type="button"
          className="view-switch-button"
          aria-pressed={view === current}
          onClick={() => setSidebarView(view)}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}

export function RecentFiles({ repo }: { repo: string }) {
  const files = useApp((state) => state.files);
  const currentPath = useApp((state) => state.route.path);
  const syncing = useApp((state) =>
    ["cloning", "pulling"].includes(state.status.phase),
  );
  const headingId = useId();
  const now = useNow();

  const recent = useMemo(
    () =>
      [...files.values()]
        .filter(
          (file): file is typeof file & { updatedAt: number } =>
            file.updatedAt !== undefined &&
            !isDeleted(file) &&
            isTextPath(file.path),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, RECENT_LIMIT),
    [files],
  );

  // 中のボタンの間を、上下キーで移れるようにする
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(".search-hit"),
    ];
    const index = items.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    if (event.key === "ArrowDown") items[index + 1]?.focus();
    else if (event.key === "ArrowUp") items[index - 1]?.focus();
    else if (event.key === "Enter" && opensToSide(event)) {
      openToSide(items[index]?.dataset.path ?? "");
    } else return;
    event.preventDefault();
  };

  return (
    <div className="tree">
      <div className="tree-toolbar">
        <h2 className="visually-hidden" id={headingId}>
          最近更新したファイル
        </h2>
        <SidebarViewSwitch />
      </div>
      <div className="search-results">
        {recent.length === 0 && (
          <p className="tree-empty" role="status">
            {syncing
              ? "更新日時を取得中…"
              : "更新日時の分かるファイルがまだありません"}
          </p>
        )}
        <ul
          className="search-list"
          aria-labelledby={headingId}
          onKeyDown={onKeyDown}
        >
          {recent.map((file) => {
            const isCurrent = file.path === currentPath;
            const dir = dirname(file.path);
            return (
              <li key={file.path}>
                <button
                  type="button"
                  className={`search-hit recent-hit ${isCurrent ? "is-current" : ""}`}
                  aria-current={isCurrent ? "page" : undefined}
                  data-path={file.path}
                  onClick={(event) => {
                    if (opensToSide(event)) openToSide(file.path);
                    else navigate({ repo, path: file.path });
                  }}
                >
                  <span className="recent-hit-line">
                    <span className="search-hit-name">
                      {basename(file.path)}
                    </span>
                    <time
                      className="recent-hit-time"
                      dateTime={new Date(file.updatedAt).toISOString()}
                      title={formatDateTime(file.updatedAt)}
                    >
                      {formatRelativeTime(file.updatedAt, now)}
                    </time>
                  </span>
                  {dir !== "" && (
                    <span className="search-hit-dir recent-hit-dir">{dir}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** 「3分前」の表示が古くならないよう、1分ごとに現在時刻を更新する */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}
