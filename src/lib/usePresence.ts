import { useEffect, useState } from "react";

/**
 * 値がnullになった後も、消える動きが終わるまで直前の値を返し続ける。
 * 消える動きの間はleavingがtrueになる
 */
export function usePresence<T>(
  value: T | null,
  exitMs: number,
): { shown: T | null; leaving: boolean } {
  const [shown, setShown] = useState(value);
  if (value !== null && value !== shown) setShown(value);

  useEffect(() => {
    if (value !== null) return;
    const timer = setTimeout(() => setShown(null), exitMs);
    return () => clearTimeout(timer);
  }, [value, exitMs]);

  return { shown, leaving: value === null && shown !== null };
}
