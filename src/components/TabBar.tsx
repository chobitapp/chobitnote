import { type KeyboardEvent, useEffect, useRef } from "react";
import { basename } from "../lib/paths";
import { closeTab, navigate, useApp } from "../state/app";
import { toggleSidebar, useSidebarShown } from "../state/ui";
import { isDirty } from "../types";
import { CloseIcon, SidebarIcon } from "./icons";

export function tabId(path: string): string {
  return `tab-${encodeURIComponent(path)}`;
}

export function panelId(path: string): string {
  return `panel-${encodeURIComponent(path)}`;
}

export const SIDEBAR_ID = "sidebar";

export function TabBar() {
  const repo = useApp((state) => state.route.repo);
  const active = useApp((state) => state.route.path);
  const tabs = useApp((state) => state.tabs);
  const files = useApp((state) => state.files);
  const sidebarShown = useSidebarShown();
  const listRef = useRef<HTMLDivElement>(null);
  // キー操作でタブを切り替えたり閉じたりした後、表示中のタブへフォーカスを移す
  const refocus = useRef(false);

  const tabOf = (path: string) =>
    listRef.current?.querySelector<HTMLElement>(
      `[role=tab][data-path="${CSS.escape(path)}"]`,
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: タブの並びが変わった時も、表示中のタブを見える位置に保つ
  useEffect(() => {
    if (active === null) return;
    const tab = tabOf(active);
    tab?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (refocus.current) tab?.focus();
    refocus.current = false;
  }, [active, tabs]);

  const show = (path: string | undefined) => {
    if (path === undefined || path === active) return;
    refocus.current = true;
    navigate({ repo, path });
  };

  const close = (path: string, viaKeyboard: boolean) => {
    refocus.current = viaKeyboard;
    closeTab(path);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const path = target.dataset.path;
    if (target.getAttribute("role") !== "tab" || path === undefined) return;
    const index = tabs.indexOf(path);
    switch (event.key) {
      case "ArrowRight":
        show(tabs[(index + 1) % tabs.length]);
        break;
      case "ArrowLeft":
        show(tabs[(index - 1 + tabs.length) % tabs.length]);
        break;
      case "Home":
        show(tabs[0]);
        break;
      case "End":
        show(tabs[tabs.length - 1]);
        break;
      case "Delete":
        close(path, true);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // 表示中のタブが無い時は、先頭のタブをTabキーの入口にする
  const tabStop = active !== null && tabs.includes(active) ? active : tabs[0];

  return (
    <div className="tabbar">
      <button
        type="button"
        className="sidebar-toggle icon-button"
        title={sidebarShown ? "サイドバーを隠す" : "サイドバーを表示"}
        aria-label="サイドバー"
        aria-expanded={sidebarShown}
        aria-controls={SIDEBAR_ID}
        onClick={toggleSidebar}
      >
        <SidebarIcon />
      </button>
      {tabs.length > 0 && (
        <div
          className="tabs"
          role="tablist"
          aria-label="開いているファイル"
          ref={listRef}
          onKeyDown={onKeyDown}
        >
          {tabs.map((path) => {
            const file = files.get(path);
            const name = basename(path);
            const isActive = path === active;
            const state = file?.conflict
              ? "競合"
              : file && isDirty(file)
                ? "未コミット"
                : null;
            return (
              <div
                key={path}
                role="none"
                className={`tab ${isActive ? "is-active" : ""}`}
                title={path}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  close(path, false);
                }}
              >
                <button
                  type="button"
                  role="tab"
                  id={tabId(path)}
                  data-path={path}
                  aria-selected={isActive}
                  aria-controls={panelId(path)}
                  tabIndex={path === tabStop ? 0 : -1}
                  className="tab-label"
                  onClick={() => {
                    if (!isActive) navigate({ repo, path });
                  }}
                >
                  <span className="tab-name">{name}</span>
                  {state && (
                    <span className="visually-hidden">（{state}）</span>
                  )}
                </button>
                {/* キーボードではタブの上で Delete を押して閉じられる。Tabキーの順路には、表示中のタブの分だけ入れる */}
                {/* 未コミットの印は閉じるボタンと同じ場所に出し、ポインタを乗せた時だけ閉じるボタンに替える */}
                <span className={`tab-end ${state ? "has-mark" : ""}`}>
                  {file?.conflict ? (
                    <span
                      className="tree-mark tree-mark-warn"
                      title="競合"
                      aria-hidden="true"
                    >
                      !
                    </span>
                  ) : (
                    state && (
                      <span
                        className="tree-mark"
                        title="未コミット"
                        aria-hidden="true"
                      >
                        ●
                      </span>
                    )
                  )}
                  <button
                    type="button"
                    className="tab-close icon-button"
                    tabIndex={isActive ? 0 : -1}
                    title="閉じる"
                    aria-label={`${name} を閉じる`}
                    onClick={(event) => close(path, event.detail === 0)}
                  >
                    <CloseIcon />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
