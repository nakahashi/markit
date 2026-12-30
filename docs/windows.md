# Windows 版の課題

Windows 版に残っている課題をまとめたものです。今の振る舞いは [外部仕様](spec.md) を参照してください。

E2E は GitHub Actions の Windows で通ることを確かめています（`e2e-win.yml` を手動で起動する。配布用の zip が起動することも確かめ、zip を Artifacts に残す）。Windows の実機ではまだ確認していません。

## 配布までに必要なこと

- **リリース**: `npm run dist:win` で `lib/markit-win-x64.zip` を作れるが、GitHub Releases に置く手順がない。
- **動作確認**: Windows の実機で確認する。
  - `![](//サーバー/共有/x.png)` と書いた付箋を開いても、サーバーに接続しないことも確かめる（対策済み。[外部仕様の「画像の読み込み」](spec.md#36-markdown-のプレビュー)）。
