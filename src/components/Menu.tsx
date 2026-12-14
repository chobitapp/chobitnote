import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  label: string;
  /** 同じ操作のキーボードショートカット。表示するだけで、キーの処理は呼び出し側が行う */
  shortcut?: string;
  danger?: boolean;
  onSelect: () => void;
}

export interface MenuState {
  /** メニューを出す位置。画面の左上からの座標 */
  x: number;
  y: number;
  /** 閉じた時にフォーカスを戻す要素 */
  returnTo: HTMLElement | null;
  items: MenuItem[];
}

/** ボタンの真下に出すメニューの位置 */
export function menuBelow(button: HTMLElement, items: MenuItem[]): MenuState {
  const rect = button.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom + 4, returnTo: button, items };
}

const MARGIN = 8;

/** 操作を選ぶメニュー。上下キーで項目を移り、Escか外側のクリックで閉じる */
export function Menu({
  menu,
  label,
  onClose,
}: {
  menu: MenuState;
  label: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // 画面の端からはみ出さない位置に寄せてから、最初の項目にフォーカスを置く
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    const left = Math.min(menu.x, window.innerWidth - width - MARGIN);
    const top = Math.min(menu.y, window.innerHeight - height - MARGIN);
    element.style.left = `${Math.max(MARGIN, left)}px`;
    element.style.top = `${Math.max(MARGIN, top)}px`;
    element.querySelector<HTMLElement>("[role=menuitem]")?.focus();
  }, [menu]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const close = (restoreFocus: boolean) => {
    onClose();
    if (restoreFocus) menu.returnTo?.focus();
  };

  const move = (step: 1 | -1 | "first" | "last") => {
    const items = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []),
    ];
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? items.length - 1
          : (current + step + items.length) % items.length;
    items[next]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      className="menu"
      role="menu"
      aria-label={label}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        // メニューの外に置いたキー操作（ツリーの削除キーなど）を、メニューの中で働かせない
        event.stopPropagation();
        switch (event.key) {
          case "ArrowDown":
            move(1);
            break;
          case "ArrowUp":
            move(-1);
            break;
          case "Home":
            move("first");
            break;
          case "End":
            move("last");
            break;
          case "Escape":
            close(true);
            break;
          case "Tab":
            close(true);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    >
      {menu.items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={`menu-item ${item.danger ? "is-danger" : ""}`}
          onClick={() => {
            // 選んだ操作が入力欄などへフォーカスを移すので、ここでは戻さない
            close(false);
            item.onSelect();
          }}
        >
          <span>{item.label}</span>
          {item.shortcut && (
            <span className="menu-shortcut" aria-hidden="true">
              {item.shortcut}
            </span>
          )}
        </button>
      ))}
    </div>,
    document.body,
  );
}
