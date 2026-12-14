export function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function joinPath(...parts: string[]): string {
  return parts.filter(Boolean).join("/");
}

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(path);
}

/** 内容をブラウザに取り込み、検索と編集の対象にするファイルか */
export function isTextPath(path: string): boolean {
  return /\.(md|markdown|mdx|txt)$/i.test(path);
}

export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(path);
}

export function imageMimeType(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "svg") return "image/svg+xml";
  if (ext === "jpg") return "image/jpeg";
  return `image/${ext}`;
}

/** Markdown内の相対URLを、リポジトリ内のpathに解決する。リポジトリ外を指すURLはnull */
export function resolveRepoPath(fromFile: string, url: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//")) return null;
  const clean = url.split(/[?#]/)[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    decoded = clean;
  }
  const segments = decoded.startsWith("/")
    ? []
    : dirname(fromFile).split("/").filter(Boolean);
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(segment);
    }
  }
  return segments.join("/");
}

/** fromFileから見たtoPathへの相対URLを返す。 "notes/a.md" から "notes/assets/x.png" なら "assets/x.png" */
export function relativeUrl(fromFile: string, toPath: string): string {
  const from = dirname(fromFile).split("/").filter(Boolean);
  const to = toPath.split("/");
  let common = 0;
  while (
    common < from.length &&
    common < to.length - 1 &&
    from[common] === to[common]
  ) {
    common++;
  }
  const up = from.slice(common).map(() => "..");
  return [...up, ...to.slice(common)].map(encodeURIComponent).join("/");
}

/** ファイル名・フォルダ名として使えない時に、理由を返す */
export function validateName(name: string): string | null {
  if (name.trim() === "") return "名前を入力してください";
  if (name !== name.trim()) return "名前の前後に空白は使えません";
  if (name.includes("/") || name.includes("\\"))
    return "名前に / や \\ は使えません";
  if (name === "." || name === ".." || name === ".git")
    return "この名前は使えません";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を弾く為の正規表現
  if (/[\u0000-\u001f\u007f]/.test(name)) return "名前に制御文字は使えません";
  return null;
}

/** "notes/2026/a.md" のように / で区切ったpathとして使えない時に、理由を返す */
export function validatePath(path: string): string | null {
  if (path.trim() === "") return "名前を入力してください";
  const segments = path.split("/");
  if (segments.some((segment) => segment === "")) {
    return "/ の前後には名前を入れてください";
  }
  for (const segment of segments) {
    const error = validateName(segment);
    if (error) return error;
  }
  return null;
}
