import { useEffect, useMemo, useRef, useState } from "react";
import { blobUrl, resolveImageUrl, saveUploadedImage } from "../editor/images";
import { joinFrontmatter, splitFrontmatter } from "../lib/frontmatter";
import { isImagePath, isMarkdownPath } from "../lib/paths";
import { attempt, github, showToast, useApp } from "../state/app";
import { removeEntry } from "../state/fileOps";
import { requestNewFile, useUi } from "../state/ui";
import type { Workspace } from "../sync/workspace";
import { type FileRecord, isDeleted, isDirty } from "../types";
import { MoreIcon } from "./icons";
import { Menu, type MenuState, menuBelow } from "./Menu";
import { MilkdownEditor } from "./MilkdownEditor";
import { panelId, tabId } from "./TabBar";

/** タブごとに文書を開いたままにし、表示中のタブ以外は隠す。切り替えても、編集の取り消し履歴とスクロール位置が残る */
export function EditorPane({ workspace }: { workspace: Workspace }) {
  const active = useApp((state) => state.route.path);
  const tabs = useApp((state) => state.tabs);
  const cloning = useApp((state) => state.status.phase === "cloning");

  return (
    <>
      {active === null && (
        <div className="tab-panel">
          {cloning ? (
            <div className="empty" role="status">
              <p>GitHub からリポジトリを取り込んでいます…</p>
            </div>
          ) : (
            <div className="empty">
              <p>
                ファイル一覧からファイルを選ぶか、新しいファイルを作成してください。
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
      )}
      {tabs.map((path) => (
        <div
          key={path}
          className="tab-panel"
          role="tabpanel"
          id={panelId(path)}
          aria-labelledby={tabId(path)}
          hidden={path !== active}
        >
          <DocView workspace={workspace} path={path} />
        </div>
      ))}
    </>
  );
}

function DocView({ workspace, path }: { workspace: Workspace; path: string }) {
  const file = useApp((state) => state.files.get(path));
  const revision = useApp((state) => state.revisions[path] ?? 0);
  const cloning = useApp((state) => state.status.phase === "cloning");

  if (!file) {
    return (
      <div className="empty">
        <p>
          {cloning
            ? "GitHub からリポジトリを取り込んでいます…"
            : `${path} は見つかりません。`}
        </p>
      </div>
    );
  }

  return (
    <div className="doc">
      <div className="doc-header">
        <div className="doc-path" title={path}>
          {path.split("/").map((segment, index, all) => (
            <span
              key={all.slice(0, index + 1).join("/")}
              className={index === all.length - 1 ? "doc-path-leaf" : undefined}
            >
              {index > 0 && <span className="doc-path-separator">/</span>}
              {segment}
            </span>
          ))}
        </div>
        <FileState file={file} />
        <DocMenu workspace={workspace} file={file} />
      </div>
      {file.conflict && <ConflictBanner workspace={workspace} file={file} />}
      <div className="doc-body">
        <FileBody
          key={`${path}:${revision}`}
          workspace={workspace}
          file={file}
        />
      </div>
    </div>
  );
}

/** 開いているファイルへの操作。ファイル一覧を出していない時にも届くよう、文書の側にも置く */
function DocMenu({
  workspace,
  file,
}: {
  workspace: Workspace;
  file: FileRecord;
}) {
  const demo = useApp((state) => state.demo);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const { fullName, branch } = workspace.meta;
  const path = file.path;
  const encoded = path.split("/").map(encodeURIComponent).join("/");

  const items = [
    {
      label: "パスをコピー",
      onSelect: () =>
        void attempt(async () => {
          await navigator.clipboard.writeText(path);
          showToast("パスをコピーしました");
        }),
    },
    // 一度もコミットしていないファイルは、GitHub にまだ無い
    ...(file.remoteSha !== null && !demo
      ? [
          {
            label: "GitHub で開く",
            onSelect: () => {
              window.open(
                `https://github.com/${fullName}/blob/${branch}/${encoded}`,
                "_blank",
                "noopener",
              );
            },
          },
        ]
      : []),
    ...(isDeleted(file)
      ? []
      : [
          {
            label: "削除",
            danger: true,
            onSelect: () =>
              void attempt(async () => {
                await removeEntry(workspace, path, false);
              }),
          },
        ]),
  ];

  return (
    <>
      <button
        type="button"
        className="icon-button"
        title="ファイルの操作"
        aria-label="ファイルの操作"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onClick={(event) => setMenu(menuBelow(event.currentTarget, items))}
      >
        <MoreIcon />
      </button>
      {menu && (
        <Menu
          menu={menu}
          label="ファイルの操作"
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

function FileState({ file }: { file: FileRecord }) {
  if (file.conflict) return <span className="badge badge-warn">競合</span>;
  if (isDirty(file)) return <span className="badge">未コミット</span>;
  return <span className="badge badge-quiet">コミット済み</span>;
}

function FileBody({
  workspace,
  file,
}: {
  workspace: Workspace;
  file: FileRecord;
}) {
  if (isDeleted(file)) {
    return (
      <div className="empty">
        <p>このファイルは削除済みです。</p>
      </div>
    );
  }
  if (file.text === null) {
    return <BinaryView workspace={workspace} file={file} />;
  }
  if (isMarkdownPath(file.path)) {
    return (
      <MarkdownDoc workspace={workspace} path={file.path} initial={file.text} />
    );
  }
  return (
    <textarea
      className="plain-editor"
      aria-label={`${file.path} の内容`}
      defaultValue={file.text}
      spellCheck={false}
      // biome-ignore lint/a11y/noAutofocus: 作成した直後のファイルで、そのまま書き始められるようにする
      autoFocus={takeEditorFocus(file.path)}
      onChange={(event) => {
        const text = event.target.value;
        void attempt(() => workspace.writeText(file.path, text));
      }}
    />
  );
}

/** 作成した直後のファイルなら、本文へフォーカスを移す指示を1度だけ受け取る */
function takeEditorFocus(path: string): boolean {
  if (useUi.getState().focusEditorPath !== path) return false;
  useUi.setState({ focusEditorPath: null });
  return true;
}

function MarkdownDoc({
  workspace,
  path,
  initial,
}: {
  workspace: Workspace;
  path: string;
  initial: string;
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: このcomponentは文書ごとに作り直す。initialは最初の1回だけ読む
  const split = useMemo(() => splitFrontmatter(initial), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いた時に1度だけ受け取る
  const autoFocus = useMemo(() => takeEditorFocus(path), []);
  const frontmatter = useRef(split.frontmatter);
  const body = useRef(split.body);
  const save = () =>
    attempt(() =>
      workspace.writeText(
        path,
        joinFrontmatter(frontmatter.current, body.current),
      ),
    );

  return (
    <>
      {split.frontmatter !== "" && (
        <details className="frontmatter">
          <summary>Front matter</summary>
          <textarea
            aria-label="Front matter"
            defaultValue={split.frontmatter}
            spellCheck={false}
            rows={split.frontmatter.split("\n").length}
            onChange={(event) => {
              frontmatter.current = event.target.value;
              void save();
            }}
          />
        </details>
      )}
      <MilkdownEditor
        markdown={split.body}
        label={`${path} の本文`}
        autoFocus={autoFocus}
        onChange={(markdown) => {
          body.current = markdown;
          void save();
        }}
        resolveImage={(url) => resolveImageUrl(workspace, github(), path, url)}
        uploadImage={(file) => saveUploadedImage(workspace, path, file)}
      />
    </>
  );
}

function BinaryView({
  workspace,
  file,
}: {
  workspace: Workspace;
  file: FileRecord;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const isImage = isImagePath(file.path);

  useEffect(() => {
    if (!isImage) return;
    let active = true;
    blobUrl(workspace, github(), file.path)
      ?.then((url) => {
        if (active) setImageUrl(url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [workspace, file.path, isImage]);

  if (isImage) {
    return (
      <div className="image-view">
        {imageUrl ? (
          <img src={imageUrl} alt={file.path} />
        ) : (
          <p role="status">読み込み中…</p>
        )}
      </div>
    );
  }
  const { fullName, branch } = workspace.meta;
  return (
    <div className="empty">
      <p>この形式のファイルは chobitnote では編集できません。</p>
      <p>
        <a
          href={`https://github.com/${fullName}/blob/${branch}/${file.path}`}
          target="_blank"
          rel="noreferrer"
        >
          GitHub で開く
        </a>
      </p>
    </div>
  );
}

function ConflictBanner({
  workspace,
  file,
}: {
  workspace: Workspace;
  file: FileRecord;
}) {
  const conflict = file.conflict;
  if (!conflict) return null;
  const deletedLocally = isDeleted(file);
  const deletedRemotely = conflict.remoteSha === null;
  const resolve = (keep: "mine" | "theirs") =>
    attempt(() => workspace.resolveConflict(file.path, keep));

  return (
    <section className="conflict" aria-label="競合の解決">
      <p>
        {deletedLocally
          ? "このファイルを削除しましたが、GitHub 上では別の変更が入っています。"
          : deletedRemotely
            ? "このファイルを編集しましたが、GitHub 上では削除されています。"
            : "このファイルは GitHub 上でも変更されています。どちらを残すか選ぶまで、コミットを止めています。"}
      </p>
      <div className="conflict-actions">
        <button type="button" onClick={() => resolve("mine")}>
          {deletedLocally ? "削除する" : "自分の変更を残す"}
        </button>
        <button type="button" onClick={() => resolve("theirs")}>
          {deletedRemotely
            ? "自分の変更を捨てて削除する"
            : "GitHub の内容を使う"}
        </button>
      </div>
      {conflict.remoteText !== null && (
        <details>
          <summary>GitHub の内容を見る</summary>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: 長い内容をキーボードでスクロールできるようにする */}
          <pre tabIndex={0}>{conflict.remoteText}</pre>
        </details>
      )}
    </section>
  );
}
