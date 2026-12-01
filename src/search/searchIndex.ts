import MiniSearch from "minisearch";
import { basename } from "../lib/paths";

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

export interface SearchDoc {
  path: string;
  text: string;
}

interface IndexedDoc extends SearchDoc {
  name: string;
}

export class SearchIndex {
  private readonly mini = new MiniSearch<IndexedDoc>({
    idField: "path",
    fields: ["name", "text"],
    tokenize,
    searchOptions: { combineWith: "AND", prefix: true, boost: { name: 2 } },
  });
  private readonly texts = new Map<string, string>();

  /** putの文書を索引に載せ、removeのpathを索引から外す。既に載っているpathは内容を入れ替える */
  apply(put: SearchDoc[], remove: string[]): void {
    for (const path of remove) this.drop(path);
    for (const doc of put) {
      this.drop(doc.path);
      this.mini.add({ ...doc, name: basename(doc.path) });
      this.texts.set(doc.path, doc.text);
    }
  }

  private drop(path: string): void {
    if (!this.texts.delete(path)) return;
    this.mini.discard(path);
  }

  search(query: string, limit = 50): SearchHit[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];
    for (const result of this.mini.search(query)) {
      const path = String(result.id);
      const text = this.texts.get(path) ?? "";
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
