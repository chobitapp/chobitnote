import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { FILE_DRAG_TYPE } from "../lib/fileDrag";
import { basename } from "../lib/paths";
import {
  closeTab,
  mergeEditor,
  placeTab,
  selectTab,
  splitEditor,
  useApp,
} from "../state/app";
import type { DropZone, Group } from "../state/layout";
import {
  focusEditor,
  focusShownTab,
  SPLIT_SHORTCUT,
  toggleSidebar,
  useNarrow,
  useSidebarShown,
} from "../state/ui";
import { isDirty } from "../types";
import { CloseIcon, SidebarIcon, SplitIcon } from "./icons";
import { Menu, type MenuItem, type MenuState } from "./Menu";

export function tabId(path: string): string {
  return `tab-${encodeURIComponent(path)}`;
}

export function panelId(path: string): string {
  return `panel-${encodeURIComponent(path)}`;
}

export const SIDEBAR_ID = "sidebar";

/** 1つの分割のタブの並び。左端の分割には、サイドバーを開閉するボタンも置く */
export function TabBar({
  group,
  index: groupIndex,
  groups,
}: {
  group: Group;
  index: number;
  groups: Group[];
}) {
  const { active, paths: tabs } = group;
  const files = useApp((state) => state.files);
  const sidebarShown = useSidebarShown();
  const narrow = useNarrow();
  const listRef = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<{ path: string; state: MenuState } | null>(
    null,
  );
  const [dropTarget, setDropTarget] = useState(false);

  const tabOf = (path: string) =>
    listRef.current?.querySelector<HTMLElement>(
      `[role=tab][data-path="${CSS.escape(path)}"]`,
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: タブの並びが変わった時も、表示中のタブを見える位置に保つ
  useEffect(() => {
    if (active === null) return;
    tabOf(active)?.parentElement?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [active, tabs]);

  const show = (path: string | undefined) => {
    if (path === undefined || path === active) return;
    selectTab(path);
    focusShownTab();
  };

  const close = (path: string, viaKeyboard: boolean) => {
    closeTab(path);
    if (viaKeyboard) focusShownTab();
  };

  const place = (path: string, groupId: number, zone: DropZone) => {
    placeTab(path, groupId, zone);
    focusShownTab();
  };

  const menuItems = (path: string): MenuItem[] => {
    const left = groups[groupIndex - 1];
    const right = groups[groupIndex + 1];
    return [
      ...(tabs.length > 1 && !narrow
        ? [
            {
              label: "右に分割して移す",
              onSelect: () => place(path, group.id, "right"),
            },
          ]
        : []),
      ...(left
        ? [
            {
              label: "左の分割へ移す",
              onSelect: () => place(path, left.id, "center"),
            },
          ]
        : []),
      ...(right
        ? [
            {
              label: "右の分割へ移す",
              onSelect: () => place(path, right.id, "center"),
            },
          ]
        : []),
      {
        label: "閉じる",
        shortcut: "Delete",
        onSelect: () => close(path, true),
      },
    ];
  };

  const openMenu = (path: string, x: number, y: number) =>
    setMenu({
      path,
      state: { x, y, returnTo: tabOf(path) ?? null, items: menuItems(path) },
    });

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
      case "ContextMenu":
      case "F10": {
        if (event.key === "F10" && !event.shiftKey) return;
        const rect = target.getBoundingClientRect();
        openMenu(path, rect.left, rect.bottom);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  };

  // 表示中のタブが無い時は、先頭のタブをTabキーの入口にする
  const tabStop = active !== null && tabs.includes(active) ? active : tabs[0];

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: ドラッグは補助の操作で、同じ移動はタブのメニューからもできる
    <div
      className={`tabbar ${dropTarget ? "is-drop-target" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(FILE_DRAG_TYPE)) return;
        event.preventDefault();
        setDropTarget(true);
      }}
      onDragLeave={() => setDropTarget(false)}
      onDrop={(event) => {
        setDropTarget(false);
        const path = event.dataTransfer.getData(FILE_DRAG_TYPE);
        if (path === "") return;
        event.preventDefault();
        placeTab(path, group.id, "center");
        focusEditor();
      }}
    >
      {groupIndex === 0 && (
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
      )}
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
                draggable={!narrow}
                onDragStart={(event) => {
                  event.dataTransfer.setData(FILE_DRAG_TYPE, path);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openMenu(path, event.clientX, event.clientY);
                }}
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
                    if (!isActive) selectTab(path);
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
      {!narrow && (
        <div className="tabbar-actions">
          {tabs.length > 0 && (
            <button
              type="button"
              className="icon-button"
              title={`右に分割（${SPLIT_SHORTCUT}）`}
              aria-label="右に分割"
              aria-keyshortcuts="Meta+Alt+\ Control+Alt+\"
              onClick={() => {
                splitEditor(group.id);
                focusEditor();
              }}
            >
              <SplitIcon />
            </button>
          )}
          {groups.length > 1 && (
            <button
              type="button"
              className="icon-button"
              title={
                tabs.length > 0
                  ? "分割をやめる（タブは隣の分割へ移す）"
                  : "分割をやめる"
              }
              aria-label="分割をやめる"
              onClick={() => {
                mergeEditor(group.id);
                focusEditor();
              }}
            >
              <CloseIcon />
            </button>
          )}
        </div>
      )}
      {menu && (
        <Menu
          menu={menu.state}
          label={`${basename(menu.path)} の操作`}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
