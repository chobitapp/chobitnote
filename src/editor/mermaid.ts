type Mermaid = typeof import("mermaid").default;

let loading: Promise<Mermaid> | null = null;
let sequence = 0;

function loadMermaid(): Promise<Mermaid> {
  loading ??= import("mermaid").then((module) => module.default);
  return loading;
}

/** Mermaidのコードを図に描画した要素を返す。構文エラーの時は、エラー内容を表示する要素を返す */
export async function renderMermaid(code: string): Promise<HTMLElement> {
  const mermaid = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "neutral",
    fontFamily: "inherit",
  });
  const id = `mermaid-${sequence++}`;
  const container = document.createElement("div");
  try {
    const { svg } = await mermaid.render(id, code);
    container.className = "mermaid-figure";
    container.innerHTML = svg;
    container.title = "クリックで拡大";
    // エディタは要素をHTML文字列にして挿入し直すので、キー操作のlistenerはエディタの側で付ける
    container.tabIndex = 0;
    container.setAttribute("role", "button");
    container.setAttribute("aria-label", "図を拡大して表示");
  } catch (error) {
    //描画に失敗すると、mermaidは作業用の要素をbodyに残す
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
    container.className = "mermaid-error";
    container.textContent =
      error instanceof Error ? error.message : String(error);
  }
  return container;
}

/** 図を画面いっぱいに拡大して見せる。閉じると、フォーカスは元の図に戻る */
export function openMermaidLightbox(figure: Element): void {
  const dialog = document.createElement("dialog");
  dialog.className = "mermaid-lightbox";
  dialog.setAttribute("aria-label", "図の拡大表示");
  dialog.innerHTML = figure.innerHTML;
  const close = document.createElement("button");
  close.type = "button";
  close.className = "mermaid-lightbox-close";
  close.textContent = "閉じる";
  dialog.prepend(close);
  dialog.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
