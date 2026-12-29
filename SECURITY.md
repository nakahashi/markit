# セキュリティポリシー

## 脆弱性を見つけたら

公開の Issue やプルリクエストには書かず、GitHub の非公開の報告機能で知らせてください。

**[脆弱性を報告する](https://github.com/nakahashi/markit/security/advisories/new)**（GitHub アカウントが必要です）

次のことを、わかる範囲で書いてください。

- 何が起きるか（例: 付箋を開いただけで、フォルダの外のファイルを読まれる）
- 再現する手順。細工したファイルが必要なら、その内容
- markit のバージョンと OS のバージョン

実際の付箋の内容やパスワードなど、秘密の情報は含めないでください。

個人で開発しているため、返信や修正に時間がかかることがあります。修正した版を出すまでは、内容の公開を控えてもらえると助かります。

## 対象のバージョン

修正するのは[最新のリリース](https://github.com/nakahashi/markit/releases/latest)だけです。古い版を使っている場合は、「markit」メニューの「更新を確認...」で更新してください。このメニューのない 0.2.1 以前では、最新版を入れ直してください。新しい版が出ても、アプリからは知らせません。

## 対処の考え方

markit が何を危険と考え、どう対処しているかは [docs/security.md](docs/security.md) にまとめています。

## Reporting a vulnerability (English)

Please do not open a public issue. Report it privately through [GitHub's vulnerability reporting form](https://github.com/nakahashi/markit/security/advisories/new). Only the latest release receives fixes.
