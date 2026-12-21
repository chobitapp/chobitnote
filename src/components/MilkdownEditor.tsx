import { Crepe } from "@milkdown/crepe";
import {
  editorViewCtx,
  editorViewOptionsCtx,
  remarkStringifyOptionsCtx,
} from "@milkdown/kit/core";
import { useEffect, useRef } from "react";
import { askClaudeIcon, requestAskClaude } from "../editor/askClaude";
import { fadeBlockHandleMoves } from "../editor/blockHandle";
import { registerFocuser } from "../editor/focus";
import { openMermaidLightbox, renderMermaid } from "../editor/mermaid";
import "@milkdown/crepe/theme/common/style.css";

interface Props {
  markdown: string;
  /** 読み上げで、どの文書の本文かを伝える名前 */
  label: string;
  /** 開いた直後に本文へフォーカスを移す */
  autoFocus?: boolean;
  onChange: (markdown: string) => void;
  resolveImage: (url: string) => Promise<string>;
  uploadImage: (file: File) => Promise<string>;
}

/** 開く文書を変える時は、keyを変えて作り直す。markdownは最初の1回だけ読む */
export function MilkdownEditor(props: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const host = document.createElement("div");
    root.append(host);
    const stopFadingHandle = fadeBlockHandleMoves(host);
    //エディタは図の要素をHTML文字列にして挿入し直すので、要素に付けたlistenerは残らない
    host.addEventListener("click", (event) => {
      const figure = (event.target as Element).closest(".mermaid-figure");
      if (figure) openMermaidLightbox(figure);
    });
    // 図はボタンとしてフォーカスできる。キーボードでも拡大できるようにする
    host.addEventListener("keydown", (event) => {
      const target = event.target as Element;
      if (!target.matches(".mermaid-figure")) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      openMermaidLightbox(target);
    });

    const original = propsRef.current.markdown;
    //エディタが書き出すMarkdownは、開いただけでも元の表記と違う事がある。編集していない文書を変更扱いにしない為に、開いた直後の書き出し結果を覚えておく
    let baseline: string | null = null;
    let last = original;
    const emit = (markdown: string) => {
      if (baseline === null) return;
      const next = markdown === baseline ? original : markdown;
      if (next === last) return;
      last = next;
      propsRef.current.onChange(next);
    };

    //同じブロックの古い描画が新しい描画を上書きしないよう、依頼した順に1つずつ描く
    let rendering: Promise<void> = Promise.resolve();
    const crepe = new Crepe({
      root: host,
      defaultValue: original,
      featureConfigs: {
        [Crepe.Feature.Placeholder]: {
          text: "本文を入力。「/」でブロックを挿入",
        },
        [Crepe.Feature.CodeMirror]: {
          previewOnlyByDefault: true,
          previewLabel: "",
          previewLoading: "図を描画中…",
          previewToggleText: (previewOnly) =>
            previewOnly ? "編集" : "コードを隠す",
          searchPlaceholder: "言語を検索",
          noResultText: "見つかりません",
          copyText: "コピー",
          renderPreview: (language, content, applyPreview) => {
            if (language.toLowerCase() !== "mermaid" || content.trim() === "") {
              return null;
            }
            rendering = rendering
              .then(() => renderMermaid(content))
              .then(applyPreview);
            return undefined;
          },
        },
        [Crepe.Feature.BlockEdit]: {
          textGroup: {
            label: "テキスト",
            text: { label: "本文" },
            h1: { label: "見出し 1" },
            h2: { label: "見出し 2" },
            h3: { label: "見出し 3" },
            h4: { label: "見出し 4" },
            h5: { label: "見出し 5" },
            h6: { label: "見出し 6" },
            quote: { label: "引用" },
            divider: { label: "区切り線" },
          },
          listGroup: {
            label: "リスト",
            bulletList: { label: "箇条書き" },
            orderedList: { label: "番号付きリスト" },
            taskList: { label: "チェックリスト" },
          },
          advancedGroup: {
            label: "その他",
            image: { label: "画像" },
            codeBlock: { label: "コード" },
            table: { label: "表" },
            math: { label: "数式" },
          },
        },
        [Crepe.Feature.Toolbar]: {
          boldLabel: "太字",
          italicLabel: "斜体",
          strikethroughLabel: "取り消し線",
          codeLabel: "コード",
          latexLabel: "数式",
          linkLabel: "リンク",
          buildToolbar: (builder) => {
            builder.addGroup("ask", "AI").addItem("ask-claude", {
              icon: askClaudeIcon,
              label: "Claude に質問",
              active: () => false,
              onRun: (ctx) => requestAskClaude(ctx, propsRef.current.label),
            });
          },
        },
        [Crepe.Feature.LinkTooltip]: {
          inputPlaceholder: "リンク先の URL を貼り付け",
        },
        [Crepe.Feature.ImageBlock]: {
          proxyDomURL: (url) => propsRef.current.resolveImage(url),
          onUpload: (file) => propsRef.current.uploadImage(file),
          inlineOnUpload: (file) => propsRef.current.uploadImage(file),
          blockOnUpload: (file) => propsRef.current.uploadImage(file),
          inlineUploadButton: "アップロード",
          inlineUploadPlaceholderText: "または画像の URL を貼り付け",
          blockUploadButton: "画像をアップロード",
          blockUploadPlaceholderText: "または画像の URL を貼り付け",
          blockCaptionPlaceholderText: "キャプションを入力",
        },
      },
    });
    //書き出す箇条書きの記号を元の文書に合わせ、編集していない行の差分を減らす
    const bullet = /^[ \t]*([-*+])[ \t]/m.exec(original)?.[1] ?? "-";
    crepe.editor.config((ctx) => {
      ctx.update(remarkStringifyOptionsCtx, (options) => ({
        ...options,
        bullet: bullet as "-" | "*" | "+",
      }));
      ctx.update(editorViewOptionsCtx, (options) => ({
        ...options,
        attributes: {
          "aria-label": propsRef.current.label,
          "aria-multiline": "true",
        },
      }));
    });
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => emit(markdown));
    });
    const ready = crepe.create().then(() => {
      baseline = crepe.getMarkdown();
      const view = crepe.editor.action((ctx) => ctx.get(editorViewCtx));
      registerFocuser(view.dom, () => view.focus());
      if (propsRef.current.autoFocus) view.focus();
    });

    return () => {
      stopFadingHandle();
      host.hidden = true;
      void ready
        .then(() => {
          //変更の通知は遅延して届くので、閉じる前に最後の内容を拾う
          emit(crepe.getMarkdown());
          return crepe.destroy();
        })
        .finally(() => host.remove());
    };
  }, []);

  return <div className="editor-root" ref={rootRef} />;
}
