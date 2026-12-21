import { closeTabs, isUnder, moveTabs, openTab, type Tabs } from "./tabs";

/** 左右に並ぶ分割の1つ。それぞれがタブの並びを持つ */
export interface Group extends Tabs {
  id: number;
  /** 幅の比率。全ての分割の合計はTOTAL_SIZEになる */
  size: number;
}

/**
 * エディタの分割。同じファイルは、全ての分割を通して1つしか開かない。
 * 2つのエディタが同じファイルを別々に書き換えると、後から保存した側がもう一方の編集を消してしまう為
 */
export interface Layout {
  groups: Group[];
  /** ファイル一覧から選んだファイルを開く分割のid */
  focused: number;
}

/** 分割のどこにファイルを置くか。leftとrightは、その隣に新しい分割を作る */
export type DropZone = "center" | "left" | "right";

const TOTAL_SIZE = 100;

export function singleLayout(tabs: Tabs = { paths: [], active: null }): Layout {
  return { groups: [{ ...tabs, id: 1, size: TOTAL_SIZE }], focused: 1 };
}

export function focusedGroup(layout: Layout): Group {
  const group =
    layout.groups.find((group) => group.id === layout.focused) ??
    layout.groups[0];
  if (!group) throw new Error("分割が1つもありません");
  return group;
}

export function groupOf(layout: Layout, path: string): Group | undefined {
  return layout.groups.find((group) => group.paths.includes(path));
}

export function openPaths(layout: Layout): string[] {
  return layout.groups.flatMap((group) => group.paths);
}

export function focusGroup(layout: Layout, id: number): Layout {
  return layout.groups.some((group) => group.id === id)
    ? { ...layout, focused: id }
    : layout;
}

/** pathをフォーカスのある分割に開く。他の分割で見えていれば、そちらへフォーカスを移す */
export function openFile(layout: Layout, path: string): Layout {
  const visible = layout.groups.find((group) => group.active === path);
  if (visible) return focusGroup(layout, visible.id);
  return placeFile(layout, path, layout.focused, "center");
}

/** pathのタブを、今ある分割の中で表示する */
export function showTab(layout: Layout, path: string): Layout {
  const group = groupOf(layout, path);
  return group ? placeFile(layout, path, group.id, "center") : layout;
}

/** フォーカスのある分割で、どのタブも表示していない状態にする */
export function deselect(layout: Layout): Layout {
  return updateGroup(layout, layout.focused, (group) => ({
    ...group,
    active: null,
  }));
}

/** pathを、groupIdの分割か、その左右に作る新しい分割に置く。他で開いていれば、そこから移す */
export function placeFile(
  layout: Layout,
  path: string,
  groupId: number,
  zone: DropZone,
): Layout {
  const target = layout.groups.find((group) => group.id === groupId);
  if (!target) return layout;
  // 唯一のタブを自分の隣へ分けても、元の分割が空いて消えるだけなので何もしない
  const alone = target.paths.length === 1 && target.paths[0] === path;
  if (zone === "center" || target.paths.length === 0 || alone) {
    const opened = updateGroup(layout, groupId, (group) => ({
      ...group,
      ...openTab(group, path),
    }));
    return {
      ...takeOut(opened, path, groupId),
      focused: groupId,
    };
  }
  // 唯一のタブを他の分割の隣へ動かすのは、分割の並べ替えに当たる。幅を保ったまま動かす
  const source = groupOf(layout, path);
  if (source?.paths.length === 1) {
    const others = layout.groups.filter((group) => group !== source);
    const index = others.indexOf(target) + (zone === "right" ? 1 : 0);
    return {
      groups: others.toSpliced(index, 0, { ...source, active: path }),
      focused: source.id,
    };
  }
  const { layout: split, id } = insertGroup(layout, groupId, zone);
  const placed = updateGroup(split, id, (group) => ({
    ...group,
    paths: [path],
    active: path,
  }));
  return { ...takeOut(placed, path, id), focused: id };
}

/** 右隣の分割に開く。右隣が無ければ作る。他の分割で見えていれば、そちらへフォーカスを移す */
export function openBeside(layout: Layout, path: string): Layout {
  const current = focusedGroup(layout);
  const visible = layout.groups.find((group) => group.active === path);
  if (visible && visible.id !== current.id) {
    return focusGroup(layout, visible.id);
  }
  // 元の分割が空になる移動では、並べて見る事にならない
  if (current.paths.every((open) => open === path)) {
    return openFile(layout, path);
  }
  const next = layout.groups[layout.groups.indexOf(current) + 1];
  return next
    ? placeFile(layout, path, next.id, "center")
    : placeFile(layout, path, current.id, "right");
}

/** 右隣に空の分割を作り、フォーカスを移す。右隣が既に空なら、それを使う */
export function splitGroup(layout: Layout, id: number): Layout {
  const source = layout.groups.find((group) => group.id === id);
  if (!source || source.paths.length === 0) return layout;
  const next = layout.groups[layout.groups.indexOf(source) + 1];
  if (next?.paths.length === 0) return focusGroup(layout, next.id);
  const split = insertGroup(layout, id, "right");
  return { ...split.layout, focused: split.id };
}

/** 分割をやめ、開いていたタブを隣の分割へ移す */
export function mergeGroup(layout: Layout, id: number): Layout {
  const index = layout.groups.findIndex((group) => group.id === id);
  const source = layout.groups[index];
  const neighbor = layout.groups[index - 1] ?? layout.groups[index + 1];
  if (!source || !neighbor) return layout;
  const merged = updateGroup(layout, neighbor.id, (group) => ({
    ...group,
    paths: [...group.paths, ...source.paths],
    active: group.active ?? source.active,
  }));
  return dropGroups(merged, (group) => group.id === id);
}

/** 条件に合うタブを閉じる。タブが無くなった分割は消す */
export function closeFiles(
  layout: Layout,
  shouldClose: (path: string) => boolean,
): Layout {
  const emptied = new Set<number>();
  const groups = layout.groups.map((group) => {
    const tabs = closeTabs(group, shouldClose);
    if (group.paths.length > 0 && tabs.paths.length === 0) {
      emptied.add(group.id);
    }
    return { ...group, ...tabs };
  });
  return dropGroups({ ...layout, groups }, (group) => emptied.has(group.id));
}

/** ファイルかフォルダの移動に合わせて、その中のファイルのタブを付け替える */
export function moveFiles(layout: Layout, from: string, to: string): Layout {
  // 移動先のpathのタブが、消えたファイルの表示として残っている事がある
  const targets = new Set(
    openPaths(layout)
      .filter((path) => isUnder(path, from))
      .map((path) => to + path.slice(from.length)),
  );
  const cleared = closeFiles(
    layout,
    (path) => targets.has(path) && !isUnder(path, from),
  );
  return {
    ...cleared,
    groups: cleared.groups.map((group) => ({
      ...group,
      ...moveTabs(group, from, to),
    })),
  };
}

/** leftIdの分割と右隣の境界を動かす。ratioは、2つの幅の合計に占める左側の割合 */
export function resizeGroups(
  layout: Layout,
  leftId: number,
  ratio: number,
): Layout {
  const index = layout.groups.findIndex((group) => group.id === leftId);
  const left = layout.groups[index];
  const right = layout.groups[index + 1];
  if (!left || !right) return layout;
  const total = left.size + right.size;
  const size = total * Math.min(1, Math.max(0, ratio));
  return {
    ...layout,
    groups: layout.groups.map((group) => {
      if (group.id === left.id) return { ...group, size };
      if (group.id === right.id) return { ...group, size: total - size };
      return group;
    }),
  };
}

/** 保存した分割を読む。分割を持たない{ paths, active }の形も読める。読めない部分は捨てる */
export function parseLayout(saved: unknown): Layout {
  if (typeof saved !== "object" || saved === null) return singleLayout();
  const { groups, focused } = saved as { groups?: unknown; focused?: unknown };
  const seen = new Set<string>();
  const parsed = (Array.isArray(groups) ? groups : [saved]).flatMap(
    (group, index) => {
      if (!Array.isArray(group?.paths)) return [];
      const paths: string[] = [];
      for (const path of group.paths) {
        if (typeof path !== "string" || seen.has(path)) continue;
        seen.add(path);
        paths.push(path);
      }
      if (paths.length === 0) return [];
      return [
        {
          id: index + 1,
          paths,
          active: paths.includes(group.active) ? group.active : null,
          size: group.size > 0 ? Number(group.size) : TOTAL_SIZE,
          focused: group.id === focused,
        },
      ];
    },
  );
  const first = parsed[0];
  if (!first) return singleLayout();
  const total = parsed.reduce((sum, group) => sum + group.size, 0);
  return {
    groups: parsed.map(({ focused: _, ...group }) => ({
      ...group,
      size: (group.size / total) * TOTAL_SIZE,
    })),
    focused: (parsed.find((group) => group.focused) ?? first).id,
  };
}

function updateGroup(
  layout: Layout,
  id: number,
  change: (group: Group) => Group,
): Layout {
  return {
    ...layout,
    groups: layout.groups.map((group) =>
      group.id === id ? change(group) : group,
    ),
  };
}

/** idの分割の幅を半分にし、空いた所に空の分割を作る */
function insertGroup(
  layout: Layout,
  id: number,
  side: "left" | "right",
): { layout: Layout; id: number } {
  const newId = Math.max(...layout.groups.map((group) => group.id)) + 1;
  const groups = layout.groups.flatMap((group) => {
    if (group.id !== id) return [group];
    const size = group.size / 2;
    const resized = { ...group, size };
    const added: Group = { id: newId, paths: [], active: null, size };
    return side === "left" ? [added, resized] : [resized, added];
  });
  return { layout: { ...layout, groups }, id: newId };
}

/** exceptId以外の分割からpathのタブを取り除く */
function takeOut(layout: Layout, path: string, exceptId: number): Layout {
  const source = layout.groups.find(
    (group) => group.id !== exceptId && group.paths.includes(path),
  );
  if (!source) return layout;
  const tabs = closeTabs(source, (open) => open === path);
  const taken = updateGroup(layout, source.id, (group) => ({
    ...group,
    ...tabs,
  }));
  return tabs.paths.length > 0
    ? taken
    : dropGroups(taken, (group) => group.id === source.id);
}

/** 条件に合う分割を消し、幅とフォーカスを左隣、無ければ右隣に渡す。最後の1つは消さない */
function dropGroups(
  layout: Layout,
  shouldDrop: (group: Group) => boolean,
): Layout {
  let { groups, focused } = layout;
  for (const group of layout.groups) {
    if (!shouldDrop(group) || groups.length === 1) continue;
    const index = groups.findIndex((other) => other.id === group.id);
    const size = groups[index]?.size ?? 0;
    const heir = groups[index - 1] ?? groups[index + 1];
    if (!heir) continue;
    if (focused === group.id) focused = heir.id;
    groups = groups
      .filter((other) => other.id !== group.id)
      .map((other) =>
        other.id === heir.id ? { ...other, size: other.size + size } : other,
      );
  }
  return { groups, focused };
}
