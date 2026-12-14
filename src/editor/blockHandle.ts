/** 消える時と現れる時、それぞれにかける時間。styles.cssの.milkdown-block-handleのtransitionと揃える */
const FADE_MS = 80;

/**
 * 本文の左に出るブロック操作のハンドルを、行から行へ滑らせずに、その場で消してから移った先で出す。
 * 滑る動きは本文を読み書きしている目を引いてしまう為。
 * ハンドルの位置はエディタがstyleのtop/leftを書き換えて決めるので、書き換えを見張って元の位置へ戻し、
 * 消え終わってから新しい位置を当てる。後片付けの関数を返す
 */
export function fadeBlockHandleMoves(root: HTMLElement): () => void {
  let handle: HTMLElement | null = null;
  let handleObserver: MutationObserver | null = null;
  let timer: number | undefined;
  /** 画面に出ている位置。消えている間に来た移動先はpendingに貯め、最後のものだけ当てる */
  let shown = { top: "", left: "" };
  let pending: { top: string; left: string } | null = null;
  let visible = false;
  let applying = false;

  const place = (position: { top: string; left: string }) => {
    if (!handle) return;
    applying = true;
    handle.style.top = position.top;
    handle.style.left = position.left;
    // 自分で書き換えた分の通知は捨てる
    handleObserver?.takeRecords();
    applying = false;
  };

  const onHandleChange = () => {
    if (!handle || applying) return;
    const wasVisible = visible;
    visible = handle.dataset.show === "true";
    const next = { top: handle.style.top, left: handle.style.left };
    const moved = next.top !== shown.top || next.left !== shown.left;

    if (!wasVisible || !visible) {
      // 消えている所から出る時は、その場で出せばよい
      if (timer === undefined) shown = next;
      else pending = next;
      return;
    }
    if (!moved && pending === null) return;

    pending = next;
    place(shown);
    if (timer !== undefined) return;
    handle.classList.add("is-moving");
    timer = window.setTimeout(() => {
      timer = undefined;
      if (!handle) return;
      if (pending) {
        shown = pending;
        pending = null;
        place(shown);
      }
      handle.classList.remove("is-moving");
    }, FADE_MS);
  };

  const attach = (element: HTMLElement) => {
    handle = element;
    shown = { top: element.style.top, left: element.style.left };
    visible = element.dataset.show === "true";
    handleObserver = new MutationObserver(onHandleChange);
    handleObserver.observe(element, {
      attributes: true,
      attributeFilter: ["style", "data-show"],
    });
  };

  // ハンドルはエディタの準備が済んでから足されるので、現れるのを待つ
  const findHandle = () =>
    root.querySelector<HTMLElement>(".milkdown-block-handle");
  const existing = findHandle();
  const rootObserver = new MutationObserver(() => {
    const found = findHandle();
    if (!found) return;
    rootObserver.disconnect();
    attach(found);
  });
  if (existing) attach(existing);
  else rootObserver.observe(root, { childList: true, subtree: true });

  return () => {
    rootObserver.disconnect();
    handleObserver?.disconnect();
    window.clearTimeout(timer);
  };
}
