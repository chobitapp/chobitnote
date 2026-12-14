import { expect, test } from "vitest";
import { validatePath } from "./paths";

test("/ で区切ったpathは、各部分が名前として使えれば通す", () => {
  expect(validatePath("bbb.md")).toBeNull();
  expect(validatePath("xxx/bbb.md")).toBeNull();
  expect(validatePath("xxx/yyy/bbb.md")).toBeNull();
});

test("/ の前後が空のpathは通さない", () => {
  for (const path of ["/bbb.md", "xxx/", "xxx//bbb.md"]) {
    expect(validatePath(path), path).not.toBeNull();
  }
});

test("途中のフォルダ名に使えない名前があれば通さない", () => {
  for (const path of [
    "../bbb.md",
    "xxx/./bbb.md",
    ".git/config",
    "a\\b/c.md",
  ]) {
    expect(validatePath(path), path).not.toBeNull();
  }
});
