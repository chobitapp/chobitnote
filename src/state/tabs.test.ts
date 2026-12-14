import { expect, test } from "vitest";
import { closeTabs, moveTabs, openTab } from "./tabs";

test("開いていないファイルは末尾の新しいタブに開き、開いているファイルはそのタブに切り替える", () => {
  const tabs = { paths: ["a.md", "b.md"], active: "a.md" };

  expect(openTab(tabs, "c.md")).toEqual({
    paths: ["a.md", "b.md", "c.md"],
    active: "c.md",
  });
  expect(openTab(tabs, "b.md")).toEqual({
    paths: ["a.md", "b.md"],
    active: "b.md",
  });
});

test("表示中のタブを閉じると右隣を表示し、右端なら左隣を表示する", () => {
  const paths = ["a.md", "b.md", "c.md"];

  expect(closeTabs({ paths, active: "b.md" }, (p) => p === "b.md")).toEqual({
    paths: ["a.md", "c.md"],
    active: "c.md",
  });
  expect(closeTabs({ paths, active: "c.md" }, (p) => p === "c.md")).toEqual({
    paths: ["a.md", "b.md"],
    active: "b.md",
  });
  expect(
    closeTabs({ paths: ["a.md"], active: "a.md" }, (p) => p === "a.md"),
  ).toEqual({ paths: [], active: null });
});

test("表示中でないタブを閉じても、表示中のタブは変わらない", () => {
  const tabs = { paths: ["a.md", "b.md", "c.md"], active: "a.md" };

  expect(closeTabs(tabs, (p) => p === "c.md")).toEqual({
    paths: ["a.md", "b.md"],
    active: "a.md",
  });
});

test("フォルダを削除すると、表示中のタブの隣にあるタブも中身なら飛ばして表示する", () => {
  const tabs = {
    paths: ["a.md", "docs/x.md", "docs/y.md", "b.md"],
    active: "docs/x.md",
  };

  expect(closeTabs(tabs, (p) => p.startsWith("docs/"))).toEqual({
    paths: ["a.md", "b.md"],
    active: "b.md",
  });
});

test("フォルダを移動すると、その中のファイルのタブを移動先に付け替える", () => {
  const tabs = {
    paths: ["docs/x.md", "docs2.md", "a.md"],
    active: "docs/x.md",
  };

  expect(moveTabs(tabs, "docs", "notes/docs")).toEqual({
    paths: ["notes/docs/x.md", "docs2.md", "a.md"],
    active: "notes/docs/x.md",
  });
});
