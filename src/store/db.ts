import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import type { FileRecord, RepoMeta } from "../types";

interface Schema extends DBSchema {
  repos: { key: string; value: RepoMeta };
  files: {
    key: [string, string];
    value: FileRecord;
    indexes: { byRepo: string };
  };
}

export class LocalStore {
  private constructor(private readonly db: IDBPDatabase<Schema>) {}

  static async open(name = "chobitnote"): Promise<LocalStore> {
    const db = await openDB<Schema>(name, 1, {
      upgrade(database) {
        database.createObjectStore("repos", { keyPath: "fullName" });
        const files = database.createObjectStore("files", {
          keyPath: ["repo", "path"],
        });
        files.createIndex("byRepo", "repo");
      },
    });
    return new LocalStore(db);
  }

  listRepos(): Promise<RepoMeta[]> {
    return this.db.getAll("repos");
  }

  getRepo(fullName: string): Promise<RepoMeta | undefined> {
    return this.db.get("repos", fullName);
  }

  async putRepo(meta: RepoMeta): Promise<void> {
    await this.db.put("repos", meta);
  }

  getFiles(fullName: string): Promise<FileRecord[]> {
    return this.db.getAllFromIndex("files", "byRepo", fullName);
  }

  /** ファイルの書き込みと削除、リポジトリ情報の更新を1つのトランザクションで行う */
  async apply(change: {
    put?: FileRecord[];
    remove?: { repo: string; path: string }[];
    meta?: RepoMeta;
  }): Promise<void> {
    const tx = this.db.transaction(["repos", "files"], "readwrite");
    const files = tx.objectStore("files");
    for (const file of change.put ?? []) void files.put(file);
    for (const file of change.remove ?? [])
      void files.delete([file.repo, file.path]);
    if (change.meta) void tx.objectStore("repos").put(change.meta);
    await tx.done;
  }

  async removeRepo(fullName: string): Promise<void> {
    const tx = this.db.transaction(["repos", "files"], "readwrite");
    void tx.objectStore("repos").delete(fullName);
    let cursor = await tx
      .objectStore("files")
      .index("byRepo")
      .openKeyCursor(fullName);
    while (cursor) {
      void tx.objectStore("files").delete(cursor.primaryKey);
      cursor = await cursor.continue();
    }
    await tx.done;
  }
}
