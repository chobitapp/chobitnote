import type { FileRecord } from "../types";
import type { SearchDoc, SearchHit } from "./searchIndex";
import type { SearchRequest, SearchResponse } from "./worker";

const SEND_DELAY_MS = 1000;

/** 全文検索の索引をWeb Workerに持たせる。索引の構築は文書の総量に比例して秒単位かかり、メインスレッドで行うと画面が止まる */
export class SearchClient {
  private worker: Worker | null = null;
  private files: ReadonlyMap<string, FileRecord> = new Map();
  /** workerに送った内容のblob sha */
  private readonly sent = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private applying = 0;
  private nextId = 0;
  private readonly waiting = new Map<number, (hits: SearchHit[]) => void>();

  /** workerが索引の構築や更新を終えていない */
  get busy(): boolean {
    return this.applying > 0;
  }

  /** 索引に載せるファイルの現在の状態を渡す。workerへは、間を置いてまとめて送る */
  setFiles(files: ReadonlyMap<string, FileRecord>): void {
    this.files = files;
    this.timer ??= setTimeout(() => this.send(), SEND_DELAY_MS);
  }

  /** 別のリポジトリに切り替える前に、索引を空にする */
  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.files = new Map();
    this.sent.clear();
    if (this.worker) this.post({ type: "reset" });
  }

  /** 渡し済みのファイルの内容を索引に反映してから検索する */
  search(query: string): Promise<SearchHit[]> {
    this.send();
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.post({ type: "search", id, query });
    });
  }

  private send(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const put: SearchDoc[] = [];
    const remove: string[] = [];
    for (const path of this.sent.keys()) {
      const file = this.files.get(path);
      if (!file || file.text === null || file.localSha === null) {
        remove.push(path);
      }
    }
    for (const path of remove) this.sent.delete(path);
    for (const file of this.files.values()) {
      if (file.text === null || file.localSha === null) continue;
      if (this.sent.get(file.path) === file.localSha) continue;
      put.push({ path: file.path, text: file.text });
      this.sent.set(file.path, file.localSha);
    }
    if (put.length === 0 && remove.length === 0) return;
    this.applying++;
    this.post({ type: "apply", put, remove });
  }

  private post(request: SearchRequest): void {
    if (!this.worker) {
      this.worker = new Worker(new URL("./worker.ts", import.meta.url), {
        type: "module",
      });
      this.worker.addEventListener(
        "message",
        (event: MessageEvent<SearchResponse>) => this.receive(event.data),
      );
    }
    this.worker.postMessage(request);
  }

  private receive(response: SearchResponse): void {
    if (response.type === "applied") {
      this.applying--;
      return;
    }
    this.waiting.get(response.id)?.(response.hits);
    this.waiting.delete(response.id);
  }
}
