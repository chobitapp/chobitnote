import { useEffect, useRef } from "react";
import { answerConfirm, useUi } from "../state/ui";

/** 取り消せない操作の確認。dialog要素のモーダルなので、開いている間は背後を操作できず、閉じるとフォーカスが元の位置に戻る */
export function ConfirmDialog() {
  const request = useUi((state) => state.confirm);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!request || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [request]);

  if (!request) return null;
  return (
    <dialog
      ref={dialogRef}
      className="confirm"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-message"
      onCancel={(event) => {
        event.preventDefault();
        answerConfirm(false);
      }}
    >
      <h2 id="confirm-title">{request.title}</h2>
      <p id="confirm-message">{request.message}</p>
      <div className="confirm-actions">
        {/* 誤ってEnterを押しても消えないよう、最初のフォーカスはキャンセルに置く */}
        {/* biome-ignore lint/a11y/noAutofocus: モーダルを開いた時の最初のフォーカス位置を決める */}
        <button type="button" autoFocus onClick={() => answerConfirm(false)}>
          キャンセル
        </button>
        <button
          type="button"
          className="button-danger"
          onClick={() => answerConfirm(true)}
        >
          {request.confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
