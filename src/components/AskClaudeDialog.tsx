import { useEffect, useRef, useState } from "react";
import { buildPrompt, openInClaude } from "../editor/askClaude";
import { useUi } from "../state/ui";

/** 選択した文に質問文を添えて、Claudeデスクトップアプリへ渡す */
export function AskClaudeDialog() {
  const request = useUi((state) => state.askClaude);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [question, setQuestion] = useState("");
  const open = request !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    setQuestion("");
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!request) return null;
  const close = () => useUi.setState({ askClaude: null });
  const submit = async () => {
    const prompt = buildPrompt(
      request.documentName,
      request.selected,
      question,
    );
    const passed = await openInClaude(prompt);
    close();
    if (!passed) {
      window.alert(
        "選択した文が長いので、クリップボードにコピーしました。Claude の入力欄に貼り付けてください。",
      );
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="confirm ask-claude"
      aria-labelledby="ask-claude-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h2 id="ask-claude-title">Claude に質問</h2>
        <blockquote className="ask-claude-quote">{request.selected}</blockquote>
        <textarea
          autoFocus
          aria-label="質問"
          placeholder="質問を入力（⌘Enter で開く）"
          rows={3}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="confirm-actions">
          <button type="button" onClick={close}>
            キャンセル
          </button>
          <button type="submit" className="button-primary">
            Claude で開く
          </button>
        </div>
      </form>
    </dialog>
  );
}
