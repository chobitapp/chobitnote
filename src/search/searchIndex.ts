import MiniSearch from "minisearch";
import { basename } from "../lib/paths";
import { type FileRecord, isDeleted } from "../types";

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u;
const WORD = /[\p{L}\p{N}_]/u;

/** 日本語は単語の境界が無いので2文字ずつに分け、それ以外は単語で分ける。"全文検索API" は ["全文", "文検", "検索", "api"] */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let run = "";
  let runIsCjk = false;
  const flush = () => {
    if (run === "") return;
    if (runIsCjk) {
      const chars = [...run];
      if (chars.length === 1) tokens.push(run);
      for (let i = 0; i < chars.length - 1; i++) {
        tokens.push(`${chars[i]}${chars[i + 1]}`);
      }
    } else {
      tokens.push(run);
    }
    run = "";
  };
  for (const char of text.toLowerCase()) {
    const isCjk = CJK.test(char);
    if (!isCjk && !WORD.test(char)) {
      flush();
      continue;
    }
    if (run !== "" && isCjk !== runIsCjk) flush();
    runIsCjk = isCjk;
    run += char;
  }
  flush();
  return tokens;
}

export interface SnippetPart {
  text: string;
  match: boolean;
}

export interface SearchHit {
  path: string;
  snippet: SnippetPart[];
}

interface Doc {
  path: string;
  name: string;
  text: string;
}

export class SearchIndex {
  private readonly mini = new MiniSearch<Doc>({
    idField: "path",
    fields: ["name", "text"],
    tokenize,
    searchOptions: { combineWith: "AND", prefix: true, boost: { name: 2 } },
  });
  private readonly indexed = new Map<string, string>();

  /** 索引をfilesの現在の内容に合わせる。内容が変わったファイルだけ入れ替える */
  update(files: ReadonlyMap<string, FileRecord>): void {
    for (const path of [...this.indexed.keys()]) {
      const file = files.get(path);
      if (!file || isDeleted(file) || file.text === null) {
        this.mini.discard(path);
        this.indexed.delete(path);
      }
    }
    for (const file of files.values()) {
      if (file.text === null || file.localSha === null) continue;
      if (this.indexed.get(file.path) === file.localSha) continue;
      if (this.indexed.has(file.path)) this.mini.discard(file.path);
      this.mini.add({
        path: file.path,
        name: basename(file.path),
        text: file.text,
      });
      this.indexed.set(file.path, file.localSha);
    }
  }

  search(
    query: string,
    files: ReadonlyMap<string, FileRecord>,
    limit = 50,
  ): SearchHit[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const result of this.mini.search(query)) {
      const path = String(result.id);
      const text = files.get(path)?.text ?? "";
      const haystack = `${path}\n${text}`.toLowerCase();
      // 2文字ずつの索引は、離れた位置の文字の組でも一致する。語がそのまま含まれる文書だけを残す
      if (!terms.every((term) => haystack.includes(term))) continue;
      hits.push({ path, snippet: makeSnippet(text, terms) });
      if (hits.length >= limit) break;
    }
    return hits;
  }
}

function makeSnippet(text: string, terms: string[]): SnippetPart[] {
  const lower = text.toLowerCase();
  let first = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (first < 0 || index < first)) first = index;
  }
  const start = Math.max(0, first - 30);
  const end = Math.min(text.length, Math.max(first, 0) + 90);
  const slice = text.slice(start, end).replace(/\s+/g, " ");
  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  const parts: SnippetPart[] = [];
  if (start > 0) parts.push({ text: "…", match: false });
  for (const [index, part] of slice.split(pattern).entries()) {
    if (part !== "") parts.push({ text: part, match: index % 2 === 1 });
  }
  if (end < text.length) parts.push({ text: "…", match: false });
  return parts;
}
