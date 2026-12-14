import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "chobitnote",
    compatibilityDate: "2026-11-01",
    entrypoint,
    observability: { enabled: true },
    domains: ["chobitnote.nanabit.dev"],
    // 文書はドメインごとの IndexedDB に置くので、URL が複数あるとローカルコピーが分かれる。公開する URL を 1 つに絞る
    workersDev: false,
    // GitHub App の設定値。値は cf workers secrets で入れる
    env: {
      GITHUB_APP_SLUG: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
    },
    assets: {
      // SPA なので未知のパスは index.html を返す
      notFoundHandling: "single-page-application",
      // Worker を起動するのは /api/* だけにする。静的アセットへのリクエストは Worker を起動せず、無料枠を消費しない
      runWorkerFirst: ["/api/*"],
    },
  },
});
