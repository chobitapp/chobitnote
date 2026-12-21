# chobitnote

GitHubリポジトリをデータストアにする、ブラウザで動くMarkdownエディタ。

<https://chobitnote.nanabit.dev>

会員登録は無く、GitHub Appをリポジトリにインストールすると使える。文書はブラウザのIndexedDBにコピーされ、編集するとGitHubへ自動でコミットされる。

## 機能

- 記法が見えないWYSIWYG編集。編集モードと閲覧モードの切り替えは無い
- Mermaidのコードブロックを図として表示する。図をクリックすると拡大する
- ファイルはタブで開き、複数の文書を行き来できる。タブを切り替えても、編集の取り消し履歴とスクロール位置は残る。開いていたタブは次に開いた時に戻る
- エディタを左右に分割し、複数のファイルを並べて閲覧、編集できる。タブバーのボタンで分割するか、タブやファイル一覧の行を本文の左右の端へドラッグする。タブはドラッグかメニューで分割の間を移せて、境界をドラッグすると幅が変わる。分割も次に開いた時に戻る
- サイドバーでのファイルとフォルダの作成、改名、移動、削除。行の「…」か右クリックでメニューが開く。作成する時に `xxx/bbb.md` のように / で区切って入力すると、途中のフォルダも作る
- ブラウザ内の全文検索。日本語は2文字ずつに分けて索引する
- サイドバーの「最近更新」で、更新日時の新しい順にファイルを並べる。GitHubから取り込んだファイルは、そのファイルを最後に変えたコミットの日時を使う
- 入力が止まって5秒後に、ファイル単位で自動コミットする
- オフラインでも編集でき、接続が戻るとコミットする
- 同じファイルがGitHub上でも変更されていた時は、上書きせず、どちらを残すか選ぶ画面を出す

## キーボード操作

マウスを使わずに、すべての操作ができる。スクリーンリーダーには、ファイル一覧をツリー、開いているファイルをタブとして伝える。

| キー                                     | 操作                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `⌘K` / `Ctrl+K`                          | 全文検索へ移る。検索欄で `↓` を押すと結果へ移り、`Enter` で先頭の結果を開く                                                                       |
| `⌘\` / `Ctrl+\`                          | サイドバーを隠す、表示する                                                                                                                        |
| `⌘⌥N` / `Ctrl+Alt+N`                     | 新しいファイルを作る。ファイル一覧では選んでいる行の階層、それ以外では開いているファイルの階層に作る。名前を入力して `Enter` で作成し、本文へ移る |
| `⌘⌥\` / `Ctrl+Alt+\`                     | エディタを右に分割する。次に開くファイルは、新しい分割に出る                                                                                      |
| `⌘⌥1`〜`9` / `Ctrl+Alt+1`〜`9`           | 左から数えた番号の分割の本文へ移る                                                                                                                |
| ファイル一覧で `↑` `↓` `←` `→`           | 行を移る、フォルダを開閉する。文字を打つと、その文字で始まる行へ移る                                                                              |
| ファイル一覧で `Enter`                   | ファイルを開く、フォルダを開閉する                                                                                                                |
| 一覧や検索結果で `⌘Enter` / `Ctrl+Enter` | ファイルを右の分割に開く。`⌘` か `Ctrl` を押しながらのクリックでも同じ                                                                            |
| ファイル一覧で `F2`                      | 名前を変更する                                                                                                                                    |
| ファイル一覧で `Delete` / `⌘+delete`     | 削除する                                                                                                                                          |
| ファイル一覧で `Shift+F10`               | 操作のメニューを開く                                                                                                                              |
| タブで `←` `→`                           | タブを切り替える                                                                                                                                  |
| タブで `Delete`                          | タブを閉じる                                                                                                                                      |
| タブで `Shift+F10`                       | タブを他の分割へ移すメニューを開く                                                                                                                |
| 分割の境界で `←` `→`                     | 分割の幅を変える                                                                                                                                  |
| 図で `Enter`                             | 図を拡大する                                                                                                                                      |

## 開発

```bash
pnpm install
```

```bash
pnpm dev
```

開発サーバーは [portless](https://portless.sh) を通して起動し、<https://chobitnote.localhost> で開く。ポート番号はportlessが割り当てる。初回だけ `pnpm exec portless trust` で、ローカルのCAを信頼に入れる（sudoが要る）。443番を使うプロキシは、`pnpm dev` を起動すると自動で立ち上がる。portlessを通さずに起動する時は `PORTLESS=0 pnpm dev` とする。ただしその時のURLはGitHub AppのCallback URLと合わないので、GitHubとの連携は使えない。

GitHub Appを作る前でも、デモモードで画面を確かめられる。デモモードはGitHubの代わりに、localStorageに保存する擬似リポジトリへコミットする。開発サーバーでだけ有効になる。

<https://chobitnote.localhost/gh/demo/notes?demo>

その他のコマンドは次の通り。

| コマンド         | 内容                    |
| ---------------- | ----------------------- |
| `pnpm test`      | テストを実行する        |
| `pnpm check`     | Biomeのlintと整形の検査 |
| `pnpm format`    | Biomeで整形する         |
| `pnpm typecheck` | 型検査                  |
| `pnpm build`     | 本番用にビルドする      |

## GitHub Appの作成

GitHubのトークン発行はブラウザから直接呼べないので、Cloudflare Workerの `/api/auth/*` がトークン交換を行う。そのためにGitHub Appを1つ作る。

1. <https://github.com/settings/apps/new> を開く
2. 次の通りに設定して作成する
   - Homepage URL: `https://chobitnote.nanabit.dev`
   - Callback URL: `https://chobitnote.localhost/api/auth/callback` と、本番の `https://chobitnote.nanabit.dev/api/auth/callback`
   - Expire user authorization tokens: 有効
   - Request user authorization (OAuth) during installation: 有効
   - Webhook: Activeを外す
   - Repository permissions: Contentsを `Read and write` にする。Metadataは自動で `Read-only` になる
   - Where can this GitHub App be installed: 自分以外にも使わせるなら `Any account`
3. 作成後の画面でClient IDを控え、Client secretを生成する
4. `.dev.vars.example` を `.dev.vars` にコピーし、値を入れる
   - `GITHUB_APP_SLUG`: AppのURL `https://github.com/apps/<slug>` の `<slug>`
   - `GITHUB_CLIENT_ID`: Client ID
   - `GITHUB_CLIENT_SECRET`: Client secret

## デプロイ

Cloudflare Workersに、静的ファイルとWorkerをまとめて配信する。CLIはWranglerではなく [cf](https://github.com/cloudflare/cf) を使い、設定は `cloudflare.config.ts` に書く。配信先はnanabitアカウントの `chobitnote.nanabit.dev` だけで、`workers.dev` のURLは無効にしている。文書はドメインごとのIndexedDBに置くので、URLが複数あるとローカルコピーが分かれるため。

```bash
pnpm run deploy
```

`pnpm deploy` はpnpm自身のコマンドなので、`run` を付ける。cfの `nanabit` プロファイルで認証する。

GitHub Appの3つの値はWorkerのシークレットに入れる。値を変える時は、`.dev.vars` と同じ形式のファイルを用意して、デプロイと一緒に送る。

```bash
pnpm typecheck && cf deploy --profile nanabit --secrets-file .dev.vars
```

## 仕組み

- 認証: Workerがアクセストークンとリフレッシュトークンを `HttpOnly` cookieに保存する。ブラウザのJavaScriptは `/api/auth/token` からアクセストークンだけを受け取り、GitHub APIを直接呼ぶ。文書の内容はWorkerを通らない
- 取り込み: ブランチの先頭のtreeを取得し、`.md` `.markdown` `.mdx` `.txt` の内容をGraphQLでまとめて取得してIndexedDBに保存する。それ以外のファイルはpathとshaだけを持つ
- コミット: Git Data APIでtreeとコミットを作り、ブランチをfast-forwardで進める。進められなかった時はリモートを取り込んでからやり直す
- 競合: ファイルごとに、同期済みのblob shaと現在の内容のblob shaを持つ。両方が変わっていたファイルは競合として残し、解決するまでコミットしない
- 排他: 1つのリポジトリを編集できるタブは1つだけにしている。2つのタブが同じローカルコピーを別々に書き換えると、未コミットの変更が食い違う

## 制限

- 対象はデフォルトブランチだけ
- 同じファイルを2つの分割に同時に開けない。別々に書き換えると、後から保存した側がもう一方の編集を消してしまうため。別の分割で隠れているタブを開くと、今の分割へ移る
- 分割は左右だけで、上下には分けられない。幅が760px以下の画面では分割を並べず、全てのタブを1列にまとめる
- エディタがMarkdownを書き出すので、編集したファイルは表の桁揃えや強調の記号が統一される。開いただけのファイルは変更しない。箇条書きの記号は元の文書に合わせる
- 全文検索の索引は保存しておらず、ページを開くたびにWeb Workerで作り直す。日本語200万字で7秒ほどかかり、作り終えるまでの検索は結果が出るのを待つ
- ファイルとフォルダの合計が10万件を超えるか、一覧が7MBを超えるリポジトリは開けない。GitHubのtree APIが一覧を途中で打ち切るので、一覧に無いpathの有無が分からない
