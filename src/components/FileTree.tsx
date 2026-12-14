import { type DragEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  basename,
  dirname,
  joinPath,
  validateName,
  validatePath,
} from "../lib/paths";
import { attempt, navigate, showToast, useApp } from "../state/app";
import type { Workspace } from "../sync/workspace";
import { type FileRecord, isDeleted, isDirty, isListed } from "../types";
import {
  ChevronIcon,
  FileIcon,
  FolderIcon,
  NewFileIcon,
  NewFolderIcon,
  RenameIcon,
  TrashIcon,
} from "./icons";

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
  | { mode: "rename"; path: string };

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

export function FileTree({ workspace }: { workspace: Workspace }) {
  const files = useApp((state) => state.files);
  const treeFiles = useApp((state) => state.treeFiles);
  const repo = workspace.meta.fullName;
  const currentPath = useApp((state) => state.route.path);
  const tree = useMemo(() => buildTree(treeFiles), [treeFiles]);
  const { expanded, update } = useExpanded(repo, currentPath);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const open = (path: string | null) => navigate({ repo, path });

  const startNew = (mode: "new-file" | "new-folder", parent: string) => {
    if (parent !== "") update((draft) => draft.add(parent));
    setEditing({ mode, parent });
  };

  const submit = (value: string) => {
    const current = editing;
    setEditing(null);
    if (!current) return;
    const name = value.trim();
    if (name === "") return;
    // 作成では "xxx/bbb.md" のように入力すると、途中のフォルダも作る。改名は同じフォルダの中に限る
    const error =
      current.mode === "rename" ? validateName(name) : validatePath(name);
    if (error) {
      showToast(error);
      return;
    }
    void attempt(async () => {
      if (current.mode === "rename") {
        await moveTo(current.path, joinPath(dirname(current.path), name));
      } else if (current.mode === "new-file") {
        const fileName = basename(name).includes(".") ? name : `${name}.md`;
        const path = joinPath(current.parent, fileName);
        await workspace.createFile(path);
        open(path);
      } else {
        const path = joinPath(current.parent, name);
        await workspace.createFile(joinPath(path, KEEP_FILE));
        update((draft) => {
          for (let dir = path; dir !== current.parent; dir = dirname(dir)) {
            draft.add(dir);
          }
        });
      }
    });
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
    });
    if (currentPath === from || currentPath?.startsWith(`${from}/`)) {
      navigate({ repo, path: to + currentPath.slice(from.length) }, true);
    }
  };

  const remove = (node: TreeNode) => {
    const message =
      node.children === null
        ? `${node.path} を削除しますか？`
        : `フォルダ ${node.path} と、その中のファイルをすべて削除しますか？`;
    if (!window.confirm(message)) return;
    void attempt(async () => {
      await workspace.remove(node.path);
      if (
        currentPath === node.path ||
        currentPath?.startsWith(`${node.path}/`)
      ) {
        navigate({ repo, path: null }, true);
      }
    });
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

  const renderInput = (depth: number, initial: string, isFolder: boolean) => (
    <div
      className="tree-row tree-row-editing"
      style={{ paddingLeft: indent(depth) }}
    >
      <span className="tree-chevron" />
      {isFolder ? <FolderIcon /> : <FileIcon />}
      <NameInput initial={initial} onSubmit={submit} />
    </div>
  );

  const renderNodes = (nodes: TreeNode[], parent: string, depth: number) => (
    <>
      {editing &&
        editing.mode !== "rename" &&
        editing.parent === parent &&
        renderInput(depth, "", editing.mode === "new-folder")}
      {nodes.map((node) => {
        const isFolder = node.children !== null;
        if (editing?.mode === "rename" && editing.path === node.path) {
          return (
            <div key={node.path}>{renderInput(depth, node.name, isFolder)}</div>
          );
        }
        const isOpen = expanded.has(node.path);
        const file = isFolder ? undefined : files.get(node.path);
        return (
          <div key={node.path} {...(isFolder ? dropHandlers(node.path) : {})}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: ドラッグでの移動は補助の操作で、同じ移動は名前の変更からもできる */}
            <div
              className={[
                "tree-row",
                node.path === currentPath ? "is-current" : "",
                dropTarget === node.path ? "is-drop-target" : "",
              ].join(" ")}
              style={{ paddingLeft: indent(depth) }}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.setData(DRAG_TYPE, node.path);
                event.dataTransfer.effectAllowed = "move";
              }}
            >
              <button
                type="button"
                className="tree-label"
                aria-expanded={isFolder ? isOpen : undefined}
                aria-current={node.path === currentPath ? "page" : undefined}
                onClick={() => {
                  if (isFolder) {
                    update((draft) => {
                      if (!draft.delete(node.path)) draft.add(node.path);
                    });
                  } else {
                    open(node.path);
                  }
                }}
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
                {file?.conflict ? (
                  <span className="tree-mark tree-mark-warn" title="競合">
                    !
                  </span>
                ) : (
                  file &&
                  isDirty(file) && (
                    <span className="tree-mark" title="未コミット">
                      ●
                    </span>
                  )
                )}
              </button>
              <span className="tree-actions">
                {isFolder && (
                  <>
                    <IconButton
                      label="このフォルダにファイルを作成"
                      onClick={() => startNew("new-file", node.path)}
                    >
                      <NewFileIcon />
                    </IconButton>
                    <IconButton
                      label="このフォルダにフォルダを作成"
                      onClick={() => startNew("new-folder", node.path)}
                    >
                      <NewFolderIcon />
                    </IconButton>
                  </>
                )}
                <IconButton
                  label="名前を変更"
                  onClick={() =>
                    setEditing({ mode: "rename", path: node.path })
                  }
                >
                  <RenameIcon />
                </IconButton>
                <IconButton label="削除" onClick={() => remove(node)}>
                  <TrashIcon />
                </IconButton>
              </span>
            </div>
            {isFolder &&
              isOpen &&
              renderNodes(node.children ?? [], node.path, depth + 1)}
          </div>
        );
      })}
    </>
  );

  return (
    <nav className="tree" aria-label="ファイル">
      <div className="tree-toolbar">
        <span className="tree-heading">ファイル</span>
        <IconButton
          label="新しいファイル"
          onClick={() => startNew("new-file", "")}
        >
          <NewFileIcon />
        </IconButton>
        <IconButton
          label="新しいフォルダ"
          onClick={() => startNew("new-folder", "")}
        >
          <NewFolderIcon />
        </IconButton>
      </div>
      <div
        className={`tree-scroll ${dropTarget === "" ? "is-drop-target" : ""}`}
        {...dropHandlers("")}
      >
        {renderNodes(tree, "", 0)}
        {tree.length === 0 && !editing && (
          <p className="tree-empty">ファイルがありません</p>
        )}
      </div>
    </nav>
  );
}

function indent(depth: number): number {
  return 8 + depth * 14;
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

function NameInput({
  initial,
  onSubmit,
}: {
  initial: string;
  onSubmit: (value: string) => void;
}) {
  const done = useRef(false);
  const finish = (value: string) => {
    if (done.current) return;
    done.current = true;
    onSubmit(value);
  };
  return (
    <input
      className="tree-input"
      defaultValue={initial}
      aria-label="名前"
      // biome-ignore lint/a11y/noAutofocus: ユーザーが作成・改名を選んだ直後に出す入力欄
      autoFocus
      onFocus={(event) => {
        const dot = initial.lastIndexOf(".");
        event.target.setSelectionRange(0, dot > 0 ? dot : initial.length);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") finish(event.currentTarget.value);
        if (event.key === "Escape") finish("");
      }}
      onBlur={(event) => finish(event.target.value)}
    />
  );
}
