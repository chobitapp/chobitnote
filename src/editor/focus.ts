const focusers = new WeakMap<Element, () => void>();

/** 本文の要素に、エディタを通してフォーカスを移す方法を登録する */
export function registerFocuser(element: Element, focus: () => void): void {
  focusers.set(element, focus);
}

/** スクロール位置を変えずにフォーカスを移す。ProseMirrorの本文は、要素のfocus()を直接呼ぶとカーソルの位置までスクロールする */
export function focusWithoutScroll(element: HTMLElement): void {
  const focus = focusers.get(element);
  if (focus) focus();
  else element.focus({ preventScroll: true });
}
