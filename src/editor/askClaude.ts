import { editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { useUi } from "../state/ui";

// ブラウザやOSによってはURLが長いと開けない。これを超えたらクリップボード経由に切り替える
const MAX_URL_LENGTH = 8000;

export const askClaudeIcon = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path
      fill="currentColor"
      d="M10 4l1.7 4.3L16 10l-4.3 1.7L10 16l-1.7-4.3L4 10l4.3-1.7zM17.5 13l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"
    />
  </svg>
`;

/** 選択中の文を引用して、質問文を書く入力欄を出す */
export function requestAskClaude(ctx: Ctx, documentName: string) {
  const { state } = ctx.get(editorViewCtx);
  const { from, to } = state.selection;
  const selected = state.doc.textBetween(from, to, "\n\n").trim();
  if (selected === "") return;
  useUi.setState({ askClaude: { documentName, selected } });
}

export function buildPrompt(
  documentName: string,
  selected: string,
  question: string,
): string {
  const quote = selected.replace(/^/gm, "> ");
  return `「${documentName}」の次の箇所について質問です。\n\n${quote}\n\n${question.trim()}`;
}

/**
 * 手元のClaudeデスクトップアプリで、質問文を入れた新しいチャットを開く。送信はユーザーがアプリで行う。
 * URLに入りきらない時はクリップボードにコピーしてアプリを開き、falseを返す
 */
export async function openInClaude(prompt: string): Promise<boolean> {
  const url = `claude://claude.ai/new?q=${encodeURIComponent(prompt)}`;
  if (url.length <= MAX_URL_LENGTH) {
    window.location.href = url;
    return true;
  }
  await navigator.clipboard.writeText(prompt);
  window.location.href = "claude://claude.ai/new";
  return false;
}
