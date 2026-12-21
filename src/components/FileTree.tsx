import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { FILE_DRAG_TYPE } from "../lib/fileDrag";
import {
  basename,
  dirname,
  joinPath,
  validateName,
  validatePath,
} from "../lib/paths";
import {
  attempt,
  moveTabsTo,
  navigate,
  openToSide,
  showToast,
  useApp,
} from "../state/app";
import { removeEntry } from "../state/fileOps";
import {
  isNarrow,
  NEW_FILE_SHORTCUT,
  OPEN_TO_SIDE_SHORTCUT,
  opensToSide,
  useUi,
} from "../state/ui";
import type { Workspace } from "../sync/workspace";
import { type FileRecord, isDeleted, isDirty, isListed } from "../types";
import {
  ChevronIcon,
  FileIcon,
  FolderIcon,
  MoreIcon,
  NewFileIcon,
  NewFolderIcon,
} from "./icons";
import { Menu, type MenuItem, type MenuState } from "./Menu";

// gitは空のフォルダを記録できないので、フォルダ作成時にこのファイルを置く
const KEEP_FILE = ".gitkeep";
const DRAG_TYPE = "application/x-chobitnote-path";

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[] | null;
}

type Editing =
  | { mode: "new-file" | "new-folder"; parent: string }
  | { mode: "rename" | "move"; path: string };

/** 画面に出ている1行。畳んだフォルダの中は含まない */
interface Row {
  node: TreeNode;
  depth: number;
  /** 親フォルダのpath。最上位は "" */
  parent: string;
  /** 同じフォルダの中での順番。1から数える */
  position: number;
  /** 同じフォルダの中の件数 */
  size: number;
}

function visibleRows(
  nodes: TreeNode[],
  expanded: ReadonlySet<string>,
  parent = "",
  depth = 0,
  rows: Row[] = [],
): Row[] {
  nodes.forEach((node, index) => {
    rows.push({ node, depth, parent, position: index + 1, size: nodes.length });
    if (node.children && expanded.has(node.path)) {
      visibleRows(node.children, expanded, node.path, depth + 1, rows);
    }
  });
  return rows;
}

function buildTree(files: ReadonlyMap<string, FileRecord>): TreeNode[] {
  const root: TreeNode = { name: "", path: "", children: [] };
  const folders = new Map<string, TreeNode>([["", root]]);
  const folderOf = (path: string): TreeNode => {
    const existing = folders.get(path);
    if (existing) return existing;
    const node: TreeNode = { name: basename(path), path, children: [] };
    folders.set(path, node);
    folderOf(dirname(path)).children?.push(node);
    return node;
  };
  for (const file of files.values()) {
    if (!isListed(file)) continue;
    const parent = folderOf(dirname(file.path));
    if (basename(file.path) === KEEP_FILE) continue;
    parent.children?.push({
      name: basename(file.path),
      path: file.path,
      children: null,
    });
  }
  const sort = (node: TreeNode) => {
    node.children?.sort((a, b) => {
      if ((a.children === null) !== (b.children === null)) {
        return a.children === null ? 1 : -1;
      }
      return a.name.localeCompare(b.name, "ja", { numeric: true });
    });
    node.children?.forEach(sort);
  };
  sort(root);
  return root.children ?? [];
}

function useExpanded(repo: string, currentPath: string | null) {
  const storageKey = `chobitnote-expanded:${repo}`;
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
    } catch {
      return new Set();
    }
  });
  const update = (change: (draft: Set<string>) => void) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      change(next);
      localStorage.setItem(storageKey, JSON.stringify([...next]));
      return next;
    });
  };
  const updateRef = useRef(update);
  updateRef.current = update;

  useEffect(() => {
    if (!currentPath) return;
    updateRef.current((draft) => {
      for (let dir = dirname(currentPath); dir !== ""; dir = dirname(dir)) {
        draft.add(dir);
      }
    });
  }, [currentPath]);

  return { expanded, update };
}

export function FileTree({
  workspace,
  viewSwitch,
}: {
  workspace: Workspace;
  /** 見出しの代わりにツールバーへ置く、表示の切り替え */
  viewSwitch: ReactNode;
}) {
  const files = useApp((state) => state.files);
  const treeFiles = useApp((state) => state.treeFiles);
  const repo = workspace.meta.fullName;
  const currentPath = useApp((state) => state.route.path);
  const newFileRequested = useUi((state) => state.newFileRequested);
  const tree = useMemo(() => buildTree(treeFiles), [treeFiles]);
  const { expanded, update } = useExpanded(repo, currentPath);
  const rows = useMemo(() => visibleRows(tree, expanded), [tree, expanded]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path: string; state: MenuState } | null>(
    null,
  );
  // Tabキーで一覧に入った時にフォーカスが当たる行。一覧の中は矢印キーで移る
  const [tabStop, setTabStop] = useState<string | null>(null);
  // 改名や削除で行が作り直された後に、フォーカスを置く行
  const [pendingFocus, setPendingFocus] = useState<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const headingId = useId();

  const hasRow = (path: string | null) =>
    path !== null && rows.some((row) => row.node.path === path);
  const activeStop = hasRow(tabStop)
    ? tabStop
    : hasRow(currentPath)
      ? currentPath
      : (rows[0]?.node.path ?? null);

  const itemOf = (path: string) =>
    treeRef.current?.querySelector<HTMLElement>(
      `[role=treeitem][data-path="${CSS.escape(path)}"]`,
    ) ?? null;

  useEffect(() => {
    if (pendingFocus === null || editing) return;
    const item = itemOf(pendingFocus);
    if (!item) return;
    item.focus();
    setPendingFocus(null);
  });

  // 開いたファイルの行が、一覧のスクロールの外にあれば見える位置まで動かす
  const revealPath = useRef<string | null>(null);
  const [seenPath, setSeenPath] = useState<string | null>(null);
  if (seenPath !== currentPath) {
    setSeenPath(currentPath);
    revealPath.current = currentPath;
  }
  useEffect(() => {
    if (revealPath.current === null) return;
    const item = itemOf(revealPath.current);
    if (!item) return;
    item.scrollIntoView({ block: "nearest" });
    revealPath.current = null;
  });

  const open = (path: string | null) => navigate({ repo, path });

  const toggle = (path: string) =>
    update((draft) => {
      if (!draft.delete(path)) draft.add(path);
    });

  const startNew = (mode: "new-file" | "new-folder", parent: string) => {
    if (parent !== "") update((draft) => draft.add(parent));
    setEditing({ mode, parent });
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 依頼を受けた時だけ入力欄を出す
  useEffect(() => {
    if (newFileRequested === null) return;
    useUi.setState({ newFileRequested: null });
    startNew("new-file", newFileRequested);
  }, [newFileRequested]);

  const cancelEditing = (viaBlur: boolean) => {
    const current = editing;
    setEditing(null);
    if (viaBlur || !current) return;
    setPendingFocus(
      "path" in current ? current.path : current.parent || activeStop,
    );
  };

  /** 入力された名前で作成・改名・移動する。名前が使えない時は理由を返し、入力欄を開いたままにする */
  const submit = (value: string, viaBlur: boolean): string | null => {
    const current = editing;
    if (!current) return null;
    const name = value.trim();
    // 作成と移動では "xxx/bbb.md" のように入力すると、途中のフォルダも作る。改名は同じフォルダの中に限る
    const error =
      current.mode === "rename" ? validateName(name) : validatePath(name);
    if (error) return error;
    setEditing(null);
    void attempt(async () => {
      if ("path" in current) {
        const to =
          current.mode === "rename"
            ? joinPath(dirname(current.path), name)
            : name;
        try {
          await moveTo(current.path, to);
          if (!viaBlur) setPendingFocus(to);
        } catch (cause) {
          if (!viaBlur) setPendingFocus(current.path);
          throw cause;
        }
      } else if (current.mode === "new-file") {
        const fileName = basename(name).includes(".") ? name : `${name}.md`;
        const path = joinPath(current.parent, fileName);
        await workspace.createFile(path);
        if (!viaBlur) useUi.setState({ focusEditorPath: path });
        open(path);
      } else {
        const path = joinPath(current.parent, name);
        await workspace.createFile(joinPath(path, KEEP_FILE));
        update((draft) => {
          for (let dir = path; dir !== current.parent; dir = dirname(dir)) {
            draft.add(dir);
          }
        });
        if (!viaBlur) setPendingFocus(path);
      }
    });
    return null;
  };

  const moveTo = async (from: string, to: string) => {
    if (from === to) return;
    await workspace.move(from, to);
    update((draft) => {
      for (const path of [...draft]) {
        if (path === from || path.startsWith(`${from}/`)) {
          draft.delete(path);
          draft.add(to + path.slice(from.length));
        }
      }
      for (let dir = dirname(to); dir !== ""; dir = dirname(dir)) {
        draft.add(dir);
      }
    });
    moveTabsTo(from, to);
  };

  const remove = (node: TreeNode) => {
    // 削除した行の代わりに、次の行、無ければ前の行へフォーカスを移す
    const index = rows.findIndex((row) => row.node.path === node.path);
    const after = rows
      .slice(index + 1)
      .find((row) => !row.node.path.startsWith(`${node.path}/`));
    const neighbor = after ?? rows[index - 1];
    void attempt(async () => {
      const removed = await removeEntry(
        workspace,
        node.path,
        node.children !== null,
      );
      setPendingFocus(removed ? (neighbor?.node.path ?? null) : node.path);
    });
  };

  const menuItems = (node: TreeNode): MenuItem[] => [
    ...(node.children !== null
      ? [
          {
            label: "ファイルを作成",
            onSelect: () => startNew("new-file", node.path),
          },
          {
            label: "フォルダを作成",
            onSelect: () => startNew("new-folder", node.path),
          },
        ]
      : isNarrow()
        ? []
        : [
            {
              label: "右に開く",
              shortcut: OPEN_TO_SIDE_SHORTCUT,
              onSelect: () => openToSide(node.path),
            },
          ]),
    {
      label: "名前を変更",
      shortcut: "F2",
      onSelect: () => setEditing({ mode: "rename", path: node.path }),
    },
    {
      label: "別のフォルダへ移動",
      onSelect: () => setEditing({ mode: "move", path: node.path }),
    },
    {
      label: "削除",
      shortcut: "Delete",
      danger: true,
      onSelect: () => remove(node),
    },
  ];

  const openMenu = (node: TreeNode, x: number, y: number) => {
    setMenu({
      path: node.path,
      state: { x, y, returnTo: itemOf(node.path), items: menuItems(node) },
    });
  };

  const activate = (
    node: TreeNode,
    event: { metaKey: boolean; ctrlKey: boolean },
  ) => {
    if (node.children !== null) toggle(node.path);
    else if (opensToSide(event)) openToSide(node.path);
    else open(node.path);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute("role") !== "treeitem") return;
    if (event.nativeEvent.isComposing) return;
    const index = rows.findIndex(
      (row) => row.node.path === target.dataset.path,
    );
    const row = rows[index];
    if (!row) return;
    const { node } = row;
    const isFolder = node.children !== null;
    const isOpen = expanded.has(node.path);
    const focusRow = (next: Row | undefined) => {
      if (next) itemOf(next.node.path)?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        focusRow(rows[index + 1]);
        break;
      case "ArrowUp":
        focusRow(rows[index - 1]);
        break;
      case "Home":
        focusRow(rows[0]);
        break;
      case "End":
        focusRow(rows[rows.length - 1]);
        break;
      case "ArrowRight":
        if (!isFolder) return;
        if (!isOpen) toggle(node.path);
        else if (rows[index + 1]?.parent === node.path) {
          focusRow(rows[index + 1]);
        }
        break;
      case "ArrowLeft":
        if (isFolder && isOpen) toggle(node.path);
        else if (row.parent !== "") itemOf(row.parent)?.focus();
        break;
      case "Enter":
      case " ":
        activate(node, event);
        break;
      case "F2":
        setEditing({ mode: "rename", path: node.path });
        break;
      case "Delete":
        remove(node);
        break;
      case "Backspace":
        // Macのキーボードには Delete が無いので、Finder と同じ ⌘+delete でも削除する
        if (!event.metaKey) return;
        remove(node);
        break;
      case "ContextMenu":
      case "F10": {
        if (event.key === "F10" && !event.shiftKey) return;
        const rect = target.getBoundingClientRect();
        openMenu(node, rect.left + 24, rect.bottom);
        break;
      }
      default: {
        // 文字を打つと、その文字で始まる次の行へ移る
        if (event.key.length !== 1) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const letter = event.key.toLowerCase();
        const candidates = [...rows.slice(index + 1), ...rows.slice(0, index)];
        const match = candidates.find((candidate) =>
          candidate.node.name.toLowerCase().startsWith(letter),
        );
        if (!match) return;
        focusRow(match);
      }
    }
    event.preventDefault();
  };

  const dropHandlers = (folder: string) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.stopPropagation();
      setDropTarget(folder);
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: (event: DragEvent) => {
      const from = event.dataTransfer.getData(DRAG_TYPE);
      setDropTarget(null);
      if (!from) return;
      event.preventDefault();
      event.stopPropagation();
      if (dirname(from) === folder) return;
      void attempt(() => moveTo(from, joinPath(folder, basename(from))));
    },
  });

  const renderInput = (depth: number, node: TreeNode | null) => {
    if (!editing) return null;
    const isFolder = node
      ? node.children !== null
      : editing.mode === "new-folder";
    const input = {
      "new-file": {
        initial: "",
        label: "新しいファイルの名前",
        placeholder: "例: メモ または 日記/1月",
      },
      "new-folder": {
        initial: "",
        label: "新しいフォルダの名前",
        placeholder: "フォルダ名",
      },
      rename: {
        initial: node?.name ?? "",
        label: `${node?.name} の新しい名前`,
        placeholder: "",
      },
      move: {
        initial: node?.path ?? "",
        label: `${node?.name} の移動先のパス`,
        placeholder: "",
      },
    }[editing.mode];
    return (
      <NameInput
        key={`${editing.mode}:${node?.path ?? ""}`}
        {...input}
        select={editing.mode === "move" ? "folder" : "stem"}
        indent={indent(depth)}
        icon={isFolder ? <FolderIcon /> : <FileIcon />}
        onSubmit={submit}
        onCancel={cancelEditing}
      />
    );
  };

  const isNewIn = (parent: string) =>
    editing !== null && "parent" in editing && editing.parent === parent;

  const renderRow = (row: Row) => {
    const { node, depth } = row;
    const isFolder = node.children !== null;
    if (editing && "path" in editing && editing.path === node.path) {
      return <div key={node.path}>{renderInput(depth, node)}</div>;
    }
    const isOpen = expanded.has(node.path);
    const file = isFolder ? undefined : files.get(node.path);
    // ファイルの行に落とした時は、そのファイルと同じフォルダへ移す
    const dropFolder = isFolder ? node.path : row.parent;
    const state = file?.conflict
      ? "競合"
      : file && isDeleted(file)
        ? "削除済み"
        : file && isDirty(file)
          ? "未コミット"
          : null;
    return (
      <div key={node.path} role="none">
        {/* ドラッグでの移動は補助の操作で、同じ移動はメニューの「別のフォルダへ移動」からもできる */}
        <div
          role="none"
          className={[
            "tree-row",
            node.path === currentPath ? "is-current" : "",
            dropTarget === node.path ? "is-drop-target" : "",
            menu?.path === node.path ? "is-menu-open" : "",
          ].join(" ")}
          style={{ paddingLeft: indent(depth) }}
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(DRAG_TYPE, node.path);
            if (!isFolder) {
              event.dataTransfer.setData(FILE_DRAG_TYPE, node.path);
            }
            event.dataTransfer.effectAllowed = "move";
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            openMenu(node, event.clientX, event.clientY);
          }}
          {...dropHandlers(dropFolder)}
        >
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: キー操作は、一覧全体のonKeyDownで受ける */}
          <div
            role="treeitem"
            className="tree-label"
            data-path={node.path}
            tabIndex={node.path === activeStop ? 0 : -1}
            aria-level={depth + 1}
            aria-posinset={row.position}
            aria-setsize={row.size}
            aria-expanded={isFolder ? isOpen : undefined}
            aria-selected={isFolder ? undefined : node.path === currentPath}
            onFocus={() => {
              setTabStop(node.path);
              setPendingFocus(null);
            }}
            onClick={(event) => activate(node, event)}
          >
            <span className={`tree-chevron ${isOpen ? "is-open" : ""}`}>
              {isFolder && <ChevronIcon />}
            </span>
            {isFolder ? <FolderIcon /> : <FileIcon />}
            <span
              className={[
                "tree-name",
                file && file.text === null ? "is-muted" : "",
                file && isDeleted(file) ? "is-deleted" : "",
              ].join(" ")}
            >
              {node.name}
            </span>
            {state && <span className="visually-hidden">（{state}）</span>}
            {file?.conflict ? (
              <span
                className="tree-mark tree-mark-warn"
                title="競合"
                aria-hidden="true"
              >
                !
              </span>
            ) : (
              file &&
              isDirty(file) && (
                <span
                  className="tree-mark"
                  title="未コミット"
                  aria-hidden="true"
                >
                  ●
                </span>
              )
            )}
          </div>
          {/* キーボードでは行の上で F2・Delete・Shift+F10 を使うので、このボタンはTabキーの順路に入れない */}
          <button
            type="button"
            className="tree-more icon-button"
            tabIndex={-1}
            title="操作"
            aria-label={`${node.name} の操作`}
            aria-haspopup="menu"
            aria-expanded={menu?.path === node.path}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              openMenu(node, rect.left, rect.bottom + 4);
            }}
          >
            <MoreIcon />
          </button>
        </div>
        {isNewIn(node.path) && renderInput(depth + 1, null)}
      </div>
    );
  };

  return (
    <div className="tree">
      <div className="tree-toolbar">
        <h2 className="visually-hidden" id={headingId}>
          ファイル
        </h2>
        {viewSwitch}
        <IconButton
          label="新しいファイル"
          shortcut={NEW_FILE_SHORTCUT}
          keyShortcuts="Meta+Alt+N Control+Alt+N"
          onClick={(button) => {
            startNew("new-file", "");
            button.blur();
          }}
        >
          <NewFileIcon />
        </IconButton>
        <IconButton
          label="新しいフォルダ"
          onClick={(button) => {
            startNew("new-folder", "");
            button.blur();
          }}
        >
          <NewFolderIcon />
        </IconButton>
      </div>
      <div
        className={`tree-scroll ${dropTarget === "" ? "is-drop-target" : ""}`}
        {...dropHandlers("")}
      >
        {isNewIn("") && renderInput(0, null)}
        {rows.length > 0 && (
          <div
            ref={treeRef}
            role="tree"
            aria-labelledby={headingId}
            onKeyDown={onKeyDown}
          >
            {rows.map(renderRow)}
          </div>
        )}
        {rows.length === 0 && !editing && (
          <p className="tree-empty">
            まだファイルがありません。上のボタンから作成できます。
          </p>
        )}
      </div>
      {menu && (
        <Menu
          menu={menu.state}
          label={`${basename(menu.path)} の操作`}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function indent(depth: number): number {
  return 8 + depth * 14;
}

function IconButton({
  label,
  shortcut,
  keyShortcuts,
  onClick,
  children,
}: {
  label: string;
  /** マウスを載せた時に、名前と並べて見せるショートカットの表記 */
  shortcut?: string;
  /** aria-keyshortcuts に渡す値 */
  keyShortcuts?: string;
  onClick: (button: HTMLButtonElement) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      title={shortcut ? `${label}（${shortcut}）` : label}
      aria-label={label}
      aria-keyshortcuts={keyShortcuts}
      onClick={(event) => onClick(event.currentTarget)}
    >
      {children}
    </button>
  );
}

function NameInput({
  initial,
  label,
  placeholder,
  select,
  indent: paddingLeft,
  icon,
  onSubmit,
  onCancel,
}: {
  initial: string;
  label: string;
  placeholder: string;
  /** 最初に選択しておく範囲。stemは拡張子より前、folderはフォルダの部分 */
  select: "stem" | "folder";
  indent: number;
  icon: React.ReactNode;
  onSubmit: (value: string, viaBlur: boolean) => string | null;
  onCancel: (viaBlur: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const done = useRef(false);

  const finish = (value: string, viaBlur: boolean) => {
    if (done.current) return;
    const unchanged = value.trim() === "" || value === initial;
    const problem = unchanged ? null : onSubmit(value, viaBlur);
    if (problem && !viaBlur) {
      // 入力した名前を消さず、直せるように開いたままにする
      setError(problem);
      return;
    }
    done.current = true;
    if (problem) showToast(problem);
    if (unchanged || problem) onCancel(viaBlur);
  };

  return (
    <>
      <div className="tree-row tree-row-editing" style={{ paddingLeft }}>
        <span className="tree-chevron" />
        {icon}
        <input
          className="tree-input"
          defaultValue={initial}
          placeholder={placeholder}
          aria-label={label}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          // biome-ignore lint/a11y/noAutofocus: ユーザーが作成・改名を選んだ直後に出す入力欄
          autoFocus
          onFocus={(event) => {
            const slash = initial.lastIndexOf("/");
            const dot = initial.lastIndexOf(".");
            if (select === "folder") {
              event.target.setSelectionRange(0, Math.max(slash, 0));
            } else {
              event.target.setSelectionRange(0, dot > 0 ? dot : initial.length);
            }
          }}
          onChange={() => setError(null)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") finish(event.currentTarget.value, false);
            if (event.key === "Escape") {
              done.current = true;
              onCancel(false);
            }
          }}
          onBlur={(event) => finish(event.target.value, true)}
        />
      </div>
      {error && (
        <p className="tree-input-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
