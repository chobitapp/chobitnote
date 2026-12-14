import { useEffect, useRef } from "react";
import { basename } from "../lib/paths";
import { closeTab, navigate, useApp } from "../state/app";
import { isDirty } from "../types";
import { CloseIcon, MenuIcon } from "./icons";

export function TabBar({ onOpenSidebar }: { onOpenSidebar: () => void }) {
  const repo = useApp((state) => state.route.repo);
  const active = useApp((state) => state.route.path);
  const tabs = useApp((state) => state.tabs);
  const files = useApp((state) => state.files);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active === null) return;
    const tab = listRef.current?.querySelector(
      `[data-path="${CSS.escape(active)}"]`,
    );
    tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    <div className={`tabbar ${tabs.length === 0 ? "is-empty" : ""}`}>
      <button
        type="button"
        className="sidebar-toggle icon-button"
        aria-label="サイドバーを開く"
        onClick={onOpenSidebar}
      >
        <MenuIcon />
      </button>
      <div
        className="tabs"
        role="tablist"
        aria-label="開いているファイル"
        ref={listRef}
      >
        {tabs.map((path) => {
          const file = files.get(path);
          const name = basename(path);
          return (
            <div
              key={path}
              data-path={path}
              className={`tab ${path === active ? "is-active" : ""}`}
              title={path}
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                closeTab(path);
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={path === active}
                className="tab-label"
                onClick={() => {
                  if (path !== active) navigate({ repo, path });
                }}
              >
                <span className="tab-name">{name}</span>
                {file?.conflict ? (
                  <span className="tree-mark tree-mark-warn" title="競合">
                    !
                  </span>
                ) : (
                  file &&
                  isDirty(file) && (
                    <span className="tree-mark" title="未コミット">
                      ●
                    </span>
                  )
                )}
              </button>
              <button
                type="button"
                className="tab-close icon-button"
                aria-label={`${name} を閉じる`}
                onClick={() => closeTab(path)}
              >
                <CloseIcon />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
