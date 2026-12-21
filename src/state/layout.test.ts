import { expect, test } from "vitest";
import {
  closeFiles,
  type Layout,
  mergeGroup,
  moveFiles,
  openBeside,
  openFile,
  parseLayout,
  placeFile,
  splitGroup,
} from "./layout";

/** ["*a.md b.md", "c.md"] は、左にa.mdを表示中でb.mdも開き、右にc.mdだけを開いた分割 */
function layoutOf(groups: string[], focused = 1): Layout {
  return {
    groups: groups.map((text, index) => {
      const names = text.split(" ").filter(Boolean);
      return {
        id: index + 1,
        paths: names.map((name) => name.replace("*", "")),
        active: names.find((name) => name.startsWith("*"))?.slice(1) ?? null,
        size: 100 / groups.length,
      };
    }),
    focused,
  };
}

function describeLayout(layout: Layout) {
  const index = layout.groups.findIndex((group) => group.id === layout.focused);
  return {
    groups: layout.groups.map((group) =>
      group.paths
        .map((path) => (path === group.active ? `*${path}` : path))
        .join(" "),
    ),
    focused: index + 1,
  };
}

function totalSize(layout: Layout): number {
  return layout.groups.reduce((sum, group) => sum + group.size, 0);
}

// 同じファイルのエディタが2つあると、片方の編集がもう片方の保存で消える
test.each([
  ["隣で見えているファイルを開く", openFile(layoutOf(["*a b", "*c"]), "c")],
  ["隣で隠れているファイルを開く", openFile(layoutOf(["*a b", "*c"], 2), "b")],
  ["右隣に開く", openBeside(layoutOf(["*a b", "*c"]), "b")],
  ["隣の分割へ移す", placeFile(layoutOf(["*a b", "*c"]), "a", 2, "center")],
  ["新しい分割へ移す", placeFile(layoutOf(["*a b", "*c"]), "a", 2, "right")],
  ["分割をやめる", mergeGroup(layoutOf(["*a b", "*c"]), 2)],
  ["開いているpathへ改名する", moveFiles(layoutOf(["*a b", "*c z"]), "a", "z")],
  [
    "保存した内容に重複がある",
    parseLayout({
      groups: [
        { id: 1, paths: ["a", "b"], active: "a", size: 50 },
        { id: 2, paths: ["b", "c"], active: "b", size: 50 },
      ],
      focused: 2,
    }),
  ],
])("%s時、同じファイルを2つ開かない", (_name, layout) => {
  const paths = layout.groups.flatMap((group) => group.paths);
  expect(paths).toEqual([...new Set(paths)]);
  expect(paths).toHaveLength(3);
  expect(totalSize(layout)).toBeCloseTo(100);
});

test("見えているファイルを開くとその分割へ移り、隠れているファイルは今の分割に移して並べる", () => {
  const layout = layoutOf(["*a b", "*c"], 2);

  expect(describeLayout(openFile(layout, "a"))).toEqual({
    groups: ["*a b", "*c"],
    focused: 1,
  });
  expect(describeLayout(openFile(layout, "b"))).toEqual({
    groups: ["*a", "c *b"],
    focused: 2,
  });
});

test("分割すると右に空の分割ができ、次に開くファイルはそこに出る", () => {
  const split = splitGroup(layoutOf(["*a"]), 1);

  expect(describeLayout(split)).toEqual({ groups: ["*a", ""], focused: 2 });
  expect(describeLayout(openFile(split, "b"))).toEqual({
    groups: ["*a", "*b"],
    focused: 2,
  });
});

test("最後のタブを閉じた分割は消え、最後の1つの分割だけは空で残る", () => {
  const layout = layoutOf(["*a", "*b"], 2);

  const closed = closeFiles(layout, (path) => path === "b");
  expect(describeLayout(closed)).toEqual({ groups: ["*a"], focused: 1 });
  expect(totalSize(closed)).toBeCloseTo(100);

  expect(describeLayout(closeFiles(layout, () => true))).toEqual({
    groups: [""],
    focused: 1,
  });
});

test("フォルダの削除で複数の分割が同時に空になっても、残る分割が全ての幅を引き継ぐ", () => {
  const layout = layoutOf(["*a", "*docs/x", "*docs/y"], 3);

  const closed = closeFiles(layout, (path) => path.startsWith("docs/"));
  expect(describeLayout(closed)).toEqual({ groups: ["*a"], focused: 1 });
  expect(totalSize(closed)).toBeCloseTo(100);
});

test("唯一のタブを自分の隣へ分けても、分割は増えも減りもしない", () => {
  const layout = layoutOf(["*a", "*b"]);

  expect(placeFile(layout, "a", 1, "right")).toEqual(layout);
  expect(openBeside(layout, "a")).toEqual(layout);
});

test("唯一のタブを他の分割の隣へ動かすと、分割の幅を保って並べ替える", () => {
  const layout = layoutOf(["*a", "*b", "*c"]);

  const moved = placeFile(layout, "c", 1, "left");
  expect(describeLayout(moved)).toEqual({
    groups: ["*c", "*a", "*b"],
    focused: 1,
  });
  expect(moved.groups.map((group) => group.size)).toEqual(
    layout.groups.map((group) => group.size),
  );
});

test("分割を持たない形で保存したタブは、1つの分割として戻す", () => {
  const layout = parseLayout({ paths: ["a", "b"], active: "b" });

  expect(describeLayout(layout)).toEqual({ groups: ["a *b"], focused: 1 });
});
