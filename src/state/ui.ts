import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { useApp } from "./app";

/** この幅以下では、サイドバーを画面に重ねる引き出しにする。styles.cssのmedia queryと揃える */
export const NARROW_QUERY = "(max-width: 760px)";

const SIDEBAR_HIDDEN_KEY = "chobitnote-sidebar-hidden";
const SIDEBAR_VIEW_KEY = "chobitnote-sidebar-view";

/** サイドバーに、ファイルのツリーと最近更新したファイルのどちらを出すか */
export type SidebarView = "tree" | "recent";

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  resolve: (confirmed: boolean) => void;
}

/** 選択した文をClaudeに質問する入力欄に渡す内容 */
export interface AskClaudeRequest {
  documentName: string;
  selected: string;
}

interface UiState {
  /** 狭い画面で、引き出しのサイドバーを開いているか */
  drawerOpen: boolean;
  /** 広い画面で、サイドバーを畳んでいるか */
  sidebarHidden: boolean;
  sidebarView: SidebarView;
  confirm: ConfirmRequest | null;
  askClaude: AskClaudeRequest | null;
  /** ファイル一覧の外から、新しいファイルの入力欄を出すよう頼まれている時の、作成先のフォルダ。""は最上位 */
  newFileRequested: string | null;
  /** 開いた直後に本文へフォーカスを移すファイル。作成した直後に、そのまま書き始められるようにする */
  focusEditorPath: string | null;
}

export const useUi = create<UiState>(() => ({
  drawerOpen: false,
  sidebarHidden: localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1",
  sidebarView:
    localStorage.getItem(SIDEBAR_VIEW_KEY) === "recent" ? "recent" : "tree",
  confirm: null,
  askClaude: null,
  newFileRequested: null,
  focusEditorPath: null,
}));

// 引き出しからファイルを開いたら、本文が見えるよう引き出しを閉じる
useApp.subscribe((state, previous) => {
  if (state.route.path !== previous.route.path) {
    useUi.setState({ drawerOpen: false });
  }
});

export function isNarrow(): boolean {
  return window.matchMedia(NARROW_QUERY).matches;
}

function watchNarrow(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function useNarrow(): boolean {
  return useSyncExternalStore(watchNarrow, isNarrow);
}

/** サイドバーが画面に出ているか */
export function useSidebarShown(): boolean {
  const narrow = useNarrow();
  const drawerOpen = useUi((state) => state.drawerOpen);
  const sidebarHidden = useUi((state) => state.sidebarHidden);
  return narrow ? drawerOpen : !sidebarHidden;
}

export function toggleSidebar(): void {
  if (isNarrow()) {
    useUi.setState((state) => ({ drawerOpen: !state.drawerOpen }));
    return;
  }
  const sidebarHidden = !useUi.getState().sidebarHidden;
  localStorage.setItem(SIDEBAR_HIDDEN_KEY, sidebarHidden ? "1" : "0");
  useUi.setState({ sidebarHidden });
}

export function setSidebarView(sidebarView: SidebarView): void {
  localStorage.setItem(SIDEBAR_VIEW_KEY, sidebarView);
  useUi.setState({ sidebarView });
}

/** サイドバーが見えていなければ出す */
export function revealSidebar(): void {
  if (isNarrow()) useUi.setState({ drawerOpen: true });
  else if (useUi.getState().sidebarHidden) toggleSidebar();
}

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** 新しいファイルを作るショートカットの表記。⌘N と Ctrl+N はブラウザが新しいウィンドウに使い、ページからは奪えないので、Option/Alt を加える */
export const NEW_FILE_SHORTCUT = IS_MAC ? "⌘⌥N" : "Ctrl+Alt+N";

/** 新しいファイルのショートカットか。Mac では Option を押すと event.key が別の文字になるので、物理キーで見る */
export function isNewFileShortcut(event: KeyboardEvent): boolean {
  const primary = IS_MAC ? event.metaKey : event.ctrlKey;
  return primary && event.altKey && !event.shiftKey && event.code === "KeyN";
}

/** 新しいファイルの入力欄を、parent のフォルダの中に出す */
export function requestNewFile(parent = ""): void {
  revealSidebar();
  // 入力欄はツリーに出すので、最近更新したファイルを出していたらツリーに戻す
  setSidebarView("tree");
  useUi.setState({ newFileRequested: parent });
}

/** 取り消せない操作の前に確認する。確認されたらtrue */
export function confirmAction(
  request: Omit<ConfirmRequest, "resolve">,
): Promise<boolean> {
  return new Promise((resolve) => {
    useUi.getState().confirm?.resolve(false);
    useUi.setState({ confirm: { ...request, resolve } });
  });
}

export function answerConfirm(confirmed: boolean): void {
  const request = useUi.getState().confirm;
  if (!request) return;
  useUi.setState({ confirm: null });
  request.resolve(confirmed);
}
