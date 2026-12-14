import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { useApp } from "./app";

/** この幅以下では、サイドバーを画面に重ねる引き出しにする。styles.cssのmedia queryと揃える */
export const NARROW_QUERY = "(max-width: 760px)";

const SIDEBAR_HIDDEN_KEY = "chobitnote-sidebar-hidden";

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  resolve: (confirmed: boolean) => void;
}

interface UiState {
  /** 狭い画面で、引き出しのサイドバーを開いているか */
  drawerOpen: boolean;
  /** 広い画面で、サイドバーを畳んでいるか */
  sidebarHidden: boolean;
  confirm: ConfirmRequest | null;
  /** ファイル一覧の外から、新しいファイルの入力欄を出すよう頼まれている */
  newFileRequested: boolean;
  /** 開いた直後に本文へフォーカスを移すファイル。作成した直後に、そのまま書き始められるようにする */
  focusEditorPath: string | null;
}

export const useUi = create<UiState>(() => ({
  drawerOpen: false,
  sidebarHidden: localStorage.getItem(SIDEBAR_HIDDEN_KEY) === "1",
  confirm: null,
  newFileRequested: false,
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

/** サイドバーが見えていなければ出す */
export function revealSidebar(): void {
  if (isNarrow()) useUi.setState({ drawerOpen: true });
  else if (useUi.getState().sidebarHidden) toggleSidebar();
}

export function requestNewFile(): void {
  revealSidebar();
  useUi.setState({ newFileRequested: true });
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
