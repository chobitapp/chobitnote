const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 「3分前」「昨日」のように、nowから見たtimeを短く表す。30日より前は日付で表す */
export function formatRelativeTime(time: number, now: number): string {
  const elapsed = now - time;
  if (elapsed < MINUTE) return "たった今";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}分前`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}時間前`;
  const days = calendarDaysBetween(time, now);
  if (days <= 1) return "昨日";
  if (days < 30) return `${days}日前`;
  const date = new Date(time);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(
    "ja-JP",
    sameYear
      ? { month: "numeric", day: "numeric" }
      : { year: "numeric", month: "numeric", day: "numeric" },
  );
}

/** 「2026/12/17 9:05」のように、日時をそのまま表す */
export function formatDateTime(time: number): string {
  return new Date(time).toLocaleString("ja-JP", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// 24時間以上前でも、暦の上で前日なら「昨日」と呼ぶ
function calendarDaysBetween(from: number, to: number): number {
  const start = new Date(from);
  const end = new Date(to);
  const startDay = Date.UTC(
    start.getFullYear(),
    start.getMonth(),
    start.getDate(),
  );
  const endDay = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.round((endDay - startDay) / DAY);
}
