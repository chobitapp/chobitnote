type Mermaid = typeof import("mermaid").default;

let loading: Promise<Mermaid> | null = null;
let sequence = 0;

function isDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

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
    theme: isDark() ? "dark" : "neutral",
    fontFamily: "inherit",
  });
  const id = `mermaid-${sequence++}`;
  const container = document.createElement("div");
  try {
    const { svg } = await mermaid.render(id, code);
    container.className = "mermaid-figure";
    container.innerHTML = svg;
    container.title = "クリックで拡大";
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

export function openMermaidLightbox(svg: string): void {
  const dialog = document.createElement("dialog");
  dialog.className = "mermaid-lightbox";
  dialog.innerHTML = svg;
  dialog.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}
