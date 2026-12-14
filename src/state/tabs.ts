/** タブの並びと、表示中のタブ。pathの並びで持ち、同じpathは1つしか開かない */
export interface Tabs {
  paths: string[];
  active: string | null;
}

/** pathのタブを表示する。開いていなければ末尾に開く */
export function openTab(tabs: Tabs, path: string): Tabs {
  return {
    paths: tabs.paths.includes(path) ? tabs.paths : [...tabs.paths, path],
    active: path,
  };
}

/** 条件に合うタブを閉じる。表示中のタブを閉じた時は、右隣、無ければ左隣を表示する */
export function closeTabs(
  tabs: Tabs,
  shouldClose: (path: string) => boolean,
): Tabs {
  const paths = tabs.paths.filter((path) => !shouldClose(path));
  if (tabs.active === null || !shouldClose(tabs.active)) {
    return { paths, active: tabs.active };
  }
  const index = tabs.paths.indexOf(tabs.active);
  const right = tabs.paths.slice(index + 1).find((path) => !shouldClose(path));
  const left = tabs.paths
    .slice(0, Math.max(index, 0))
    .reverse()
    .find((path) => !shouldClose(path));
  return { paths, active: right ?? left ?? null };
}

/** ファイルかフォルダの移動に合わせて、その中のファイルのタブを付け替える */
export function moveTabs(tabs: Tabs, from: string, to: string): Tabs {
  const rename = (path: string) =>
    isUnder(path, from) ? to + path.slice(from.length) : path;
  return {
    paths: [...new Set(tabs.paths.map(rename))],
    active: tabs.active === null ? null : rename(tabs.active),
  };
}

/** pathそのものか、pathというフォルダの中にあるか */
export function isUnder(path: string, folderOrFile: string): boolean {
  return path === folderOrFile || path.startsWith(`${folderOrFile}/`);
}
