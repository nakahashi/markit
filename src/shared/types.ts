// main / preload / renderer で共有する型と値

// プレビューの画像を読み込む専用の URL のスキーム。src/renderer/index.html の CSP にも書いている
export const POST_IMAGE_SCHEME = 'post-image';

// プレビューで表示でき、付箋に入れられる画像のファイル名
export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

// 付箋に入れられる画像 1 枚の最大サイズ
export const MAX_IMAGE_SIZE = 20 * 1024 * 1024;

// 付箋のヘッダーの高さ。src/renderer/style.scss の .header と揃える
export const HEADER_HEIGHT = 30;

// 付箋に入れる画像。大きすぎて読み込まなかったときは data を null にする
export interface ImageInput {
  name: string;
  data: Uint8Array | null;
}

// 付箋の本文のフォント。family が null のときは「標準」（初期フォントの種類）
export interface PostFont {
  family: string | null;
  // 文字の大きさ（px）
  size: number;
}

// 付箋1枚ぶんの状態（status.json に保存される）
export interface PostState {
  bounds: Partial<Electron.Rectangle>;
  autoResize: boolean;
  font: PostFont;
}

// status.json の中身
export interface AppStatus {
  folder: string;
  // 同時に表示する付箋の上限
  maxPosts: number;
  // 完全に削除するときに確認ダイアログを出すか（「今後はこのダイアログを表示しない」で false になる）
  confirmPermanentDelete: boolean;
  // 初めてアーカイブしたときのお知らせを出したか
  archiveNoticeShown: boolean;
  // 初めて開く付箋に使うフォント（新規作成時フォント）
  newPostFont: PostFont;
  posts: Record<string, PostState>;
}

// 付箋の画面を開いたときに渡す初期値
export interface PostInit {
  content: string;
  autoResize: boolean;
  // ヘッダーに表示するファイル名。markit 付箋では表示しないので null
  fileName: string | null;
  // Markdown のファイルか。markit 付箋はファイル名を渡さないので、別に渡す
  markdown: boolean;
  // テキストファイル（.txt）か。ヘッダーのファイル名の前にテキストのマークを出す
  text: boolean;
  // アプリで新しく作った付箋か。開いたらすぐに入力できるよう、入力欄にフォーカスを当てる
  isNew: boolean;
  font: PostFont;
}

// 設定の画面で表示・変更する設定
export interface Settings {
  folder: string;
  confirmPermanentDelete: boolean;
  newPostFont: PostFont;
}
