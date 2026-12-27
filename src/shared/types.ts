// main / preload / renderer で共有する型

// 付箋1枚ぶんの状態（status.json に保存される）
export interface PostState {
  bounds: Partial<Electron.Rectangle>;
  autoResize: boolean;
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
}

// 設定の画面で表示・変更する設定
export interface Settings {
  folder: string;
  confirmPermanentDelete: boolean;
}
