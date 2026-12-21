import {
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { FILE_DRAG_TYPE } from "../lib/fileDrag";
import { focusEditorGroup, placeTab, resizeEditor, useApp } from "../state/app";
import {
  type DropZone,
  focusedGroup,
  type Group,
  openPaths,
} from "../state/layout";
import { focusEditor, requestNewFile, useNarrow } from "../state/ui";
import type { Workspace } from "../sync/workspace";
import { DocView } from "./EditorPane";
import { panelId, TabBar, tabId } from "./TabBar";

/** 分割の幅の下限（px）。styles.cssの.editor-groupのmin-widthと揃える */
const MIN_GROUP_WIDTH = 260;
const RESIZE_STEP = 0.05;
/** 端からこの割合までに落とすと、その側に新しい分割を作る */
const EDGE_RATIO = 0.3;

/** 開いている文書1つ分の表示。DOMの要素ごと分割の間を移すので、移した後も編集の取り消し履歴が残る */
interface Doc {
  element: HTMLElement;
  scrollTop: number;
}

/** エディタを左右に分割して並べる。狭い画面では並べず、全ての分割のタブを1つにまとめて出す */
export function EditorArea({ workspace }: { workspace: Workspace }) {
  const layout = useApp((state) => state.layout);
  const narrow = useNarrow();
  const docs = useRef(new Map<string, Doc>());
  const focused = focusedGroup(layout);
  const paths = openPaths(layout);
  const groups = narrow ? [{ ...focused, paths }] : layout.groups;

  const docOf = (path: string): Doc => {
    let doc = docs.current.get(path);
    if (!doc) {
      const element = document.createElement("div");
      element.className = "doc-host";
      doc = { element, scrollTop: 0 };
      docs.current.set(path, doc);
    }
    return doc;
  };

  useEffect(() => {
    const open = new Set(openPaths(layout));
    for (const path of docs.current.keys()) {
      if (!open.has(path)) docs.current.delete(path);
    }
  }, [layout]);

  return (
    <div className="editor-groups">
      {groups.map((group, index) => {
        const next = groups[index + 1];
        return (
          <Fragment key={narrow ? "all" : group.id}>
            <EditorGroup
              group={group}
              index={index}
              groups={groups}
              isFocused={group.id === focused.id}
              docOf={docOf}
            />
            {next && <GroupDivider left={group} right={next} />}
          </Fragment>
        );
      })}
      {/* 作成した直後のautoFocusは要素が画面にある時だけ効くので、要素を置くEditorGroupより後に描く */}
      {paths.map((path) =>
        createPortal(
          <DocView workspace={workspace} path={path} />,
          docOf(path).element,
          path,
        ),
      )}
    </div>
  );
}

function EditorGroup({
  group,
  index,
  groups,
  isFocused,
  docOf,
}: {
  group: Group;
  index: number;
  groups: Group[];
  isFocused: boolean;
  docOf: (path: string) => Doc;
}) {
  const ref = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { id } = group;
  const dropZone = useFileDrop(bodyRef, id, group.paths.length === 0);

  // 文書はportalで描くので、Reactのイベントはこの要素に届かない。DOMのイベントで受ける
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const focus = () => focusEditorGroup(id);
    element.addEventListener("focusin", focus);
    element.addEventListener("pointerdown", focus);
    return () => {
      element.removeEventListener("focusin", focus);
      element.removeEventListener("pointerdown", focus);
    };
  }, [id]);

  return (
    <section
      ref={ref}
      className={`editor-group ${isFocused ? "is-focused" : ""}`}
      style={{ flexGrow: group.size }}
      aria-label={
        groups.length > 1
          ? `エディタの分割 ${index + 1} / ${groups.length}`
          : undefined
      }
    >
      <TabBar group={group} index={index} groups={groups} />
      <div className="editor-group-body" ref={bodyRef}>
        {group.active === null && <EmptyPanel split={groups.length > 1} />}
        {group.paths.map((path) => (
          <TabPanel
            key={path}
            path={path}
            doc={docOf(path)}
            active={path === group.active}
          />
        ))}
        {dropZone && <div className={`drop-zone is-${dropZone}`} />}
      </div>
    </section>
  );
}

function EmptyPanel({ split }: { split: boolean }) {
  const cloning = useApp((state) => state.status.phase === "cloning");
  return (
    <div className="tab-panel" tabIndex={-1}>
      {cloning ? (
        <div className="empty" role="status">
          <p>GitHub からリポジトリを取り込んでいます…</p>
        </div>
      ) : (
        <div className="empty">
          <p>
            {split
              ? "ファイル一覧からファイルを選ぶと、ここに開きます。"
              : "ファイル一覧からファイルを選ぶか、新しいファイルを作成してください。"}
          </p>
          <p>
            <button
              type="button"
              className="button-primary"
              onClick={() => requestNewFile()}
            >
              新しいファイルを作成
            </button>
          </p>
        </div>
      )}
    </div>
  );
}

/** タブの中身。表示中でないタブも隠して残し、切り替えても編集の取り消し履歴とスクロール位置を保つ */
function TabPanel({
  path,
  doc,
  active,
}: {
  path: string;
  doc: Doc;
  active: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    ref.current?.append(doc.element);
  }, [doc]);

  // 要素を別の分割へ移すと、スクロール位置は失われる
  useLayoutEffect(() => {
    if (active && ref.current) ref.current.scrollTop = doc.scrollTop;
  }, [doc, active]);

  return (
    <div
      ref={ref}
      className="tab-panel"
      role="tabpanel"
      id={panelId(path)}
      aria-labelledby={tabId(path)}
      tabIndex={-1}
      hidden={!active}
      onScroll={(event) => {
        doc.scrollTop = event.currentTarget.scrollTop;
      }}
    />
  );
}

/** 隣り合う分割の境界。ドラッグか左右キーで幅を変え、ダブルクリックで等分にする */
function GroupDivider({ left, right }: { left: Group; right: Group }) {
  const ratio = left.size / (left.size + right.size);

  const resize = (divider: HTMLElement, toRatio: (box: Box) => number) => {
    const start = divider.previousElementSibling?.getBoundingClientRect().left;
    const end = divider.nextElementSibling?.getBoundingClientRect().right;
    if (start === undefined || end === undefined) return;
    const width = end - start;
    const min = Math.min(0.5, MIN_GROUP_WIDTH / width);
    const next = toRatio({ start, width });
    resizeEditor(left.id, Math.min(1 - min, Math.max(min, next)));
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    resize(
      event.currentTarget,
      (box) => (event.clientX - box.start) / box.width,
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -RESIZE_STEP, ArrowRight: RESIZE_STEP }[
      event.key
    ];
    if (step === undefined) return;
    event.preventDefault();
    resize(event.currentTarget, () => ratio + step);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: hrは操作を受けない区切りの要素で、幅を変えるつまみにならない
    <div
      className="group-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="分割の幅"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(ratio * 100)}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={onPointerMove}
      onDoubleClick={(event) => resize(event.currentTarget, () => 0.5)}
      onKeyDown={onKeyDown}
    />
  );
}

interface Box {
  start: number;
  width: number;
}

/** ドラッグ中のファイルを分割の本文で受け、落とすと入る場所を返す */
function useFileDrop(
  ref: RefObject<HTMLElement | null>,
  groupId: number,
  empty: boolean,
): DropZone | null {
  const [zone, setZone] = useState<DropZone | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const zoneAt = (event: DragEvent): DropZone => {
      if (empty) return "center";
      const box = element.getBoundingClientRect();
      const position = (event.clientX - box.left) / box.width;
      if (position < EDGE_RATIO) return "left";
      return position > 1 - EDGE_RATIO ? "right" : "center";
    };
    const accepts = (event: DragEvent) =>
      event.dataTransfer?.types.includes(FILE_DRAG_TYPE) ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setZone(zoneAt(event));
    };
    const onDragLeave = (event: DragEvent) => {
      if (!element.contains(event.relatedTarget as Node | null)) setZone(null);
    };
    const onDrop = (event: DragEvent) => {
      if (!accepts(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setZone(null);
      const path = event.dataTransfer?.getData(FILE_DRAG_TYPE);
      if (!path) return;
      placeTab(path, groupId, zoneAt(event));
      focusEditor();
    };
    // 本文のエディタもドラッグを処理するので、captureで先に受けて止める
    element.addEventListener("dragover", onDragOver, true);
    element.addEventListener("dragleave", onDragLeave, true);
    element.addEventListener("drop", onDrop, true);
    return () => {
      element.removeEventListener("dragover", onDragOver, true);
      element.removeEventListener("dragleave", onDragLeave, true);
      element.removeEventListener("drop", onDrop, true);
    };
  }, [ref, groupId, empty]);

  return zone;
}
