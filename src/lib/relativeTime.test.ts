import { expect, test } from "vitest";
import { formatRelativeTime } from "./relativeTime";

const now = new Date(2026, 11, 17, 12, 0).getTime();
const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) =>
  new Date(year, month - 1, day, hour, minute).getTime();

test("1時間未満は分で表す", () => {
  expect(formatRelativeTime(now - 30 * 1000, now)).toBe("たった今");
  expect(formatRelativeTime(at(12, 17, 11, 55), now)).toBe("5分前");
});

test("24時間未満は時間で表す", () => {
  expect(formatRelativeTime(at(12, 17, 9), now)).toBe("3時間前");
  expect(formatRelativeTime(at(12, 16, 13), now)).toBe("23時間前");
});

test("24時間以上前は暦の日数で表す", () => {
  expect(formatRelativeTime(at(12, 16, 9), now)).toBe("昨日");
  expect(formatRelativeTime(at(12, 15, 23), now)).toBe("2日前");
});

test("30日以上前は日付で表し、年が違えば年も付ける", () => {
  expect(formatRelativeTime(at(11, 3), now)).toBe("11/3");
  expect(formatRelativeTime(at(11, 3, 12, 0, 2025), now)).toBe("2025/11/3");
});
