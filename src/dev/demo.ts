import { GitHubClient } from "../github/client";
import { FakeGitHub, type FakeState } from "./fakeGitHub";

const STORAGE_KEY = "chobitnote-demo-remote";

const SEED: Record<string, string> = {
  "README.md": `# デモノート

chobitnote の開発用デモです。GitHub の代わりに、ブラウザ内の擬似リポジトリへコミットします。

- **見たまま**編集できます
- 入力を止めて数秒後に自動でコミットします
- [設計メモ](docs/design.md) も参照してください
`,
  "docs/design.md": `---
title: 設計メモ
tags: [design]
---

# 設計メモ

## 同期の流れ

\`\`\`mermaid
sequenceDiagram
    participant B as ブラウザ
    participant G as GitHub
    B->>G: tree と blob を取得
    B->>B: IndexedDB に保存
    B->>G: 編集をコミット
\`\`\`

## 状態遷移

\`\`\`mermaid
flowchart LR
    A[同期済み] -->|編集| B[未コミット]
    B -->|入力停止の数秒後| C[コミット中]
    C --> A
    C -->|リモートが先行| D[競合]
    D -->|解決| B
\`\`\`

| 項目 | 内容 |
| --- | --- |
| 保存先 | IndexedDB |
| 全文検索 | N-gram |
`,
  "docs/meeting/2026-12-01.md": `# 定例 2026-12-01

## 議題

1. 全文検索の精度
2. オフライン編集

> 次回は来週の火曜日
`,
  "todo.txt": "牛乳を買う\n",
};

/** GitHubの代わりに、localStorageに保存する擬似リポジトリへ接続するclientを作る */
export async function createDemoClient(): Promise<GitHubClient> {
  const saved = localStorage.getItem(STORAGE_KEY);
  const fake = await FakeGitHub.create(
    SEED,
    saved ? (JSON.parse(saved) as FakeState) : undefined,
  );
  fake.onChange = (state) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  };
  Object.assign(window, { fakeGitHub: fake });
  return new GitHubClient(
    { getToken: async () => "demo", invalidate: () => {} },
    fake.fetch,
  );
}
