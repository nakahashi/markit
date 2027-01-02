import {contextBridge, ipcRenderer, webUtils} from 'electron';
import type {ImageInput, PostColor, PostFont, PostInit} from '../shared/types';

// レンダラー（付箋の画面）に公開するAPI。
// どの付箋かはメインプロセス側で送信元ウィンドウから判断する。
const api = {
  // ショートカットは macOS にしかないので、案内に出すかどうかの判断に使う
  isMac: process.platform === 'darwin',
  init: (): Promise<PostInit> => ipcRenderer.invoke('post:init'),
  save: (content: string) => ipcRenderer.send('post:save', content),
  saveDraft: (content: string) => ipcRenderer.send('post:draft', content),
  setAutoResize: (autoResize: boolean) => ipcRenderer.send('post:set-auto-resize', autoResize),
  growHeight: (delta: number) => ipcRenderer.send('post:grow-height', delta),
  show: () => ipcRenderer.send('post:show'),
  addPost: () => ipcRenderer.send('add-post'),
  archivePost: () => ipcRenderer.send('archive-post'),
  // プレビューのリンクを開く（http / https だけ既定のブラウザで開く）
  openLink: (url: string) => ipcRenderer.send('post:open-link', url),
  // 画像を付箋フォルダに保存する。保存できたものだけ、付箋に書く相対パスを返す
  saveImages: (images: ImageInput[]): Promise<string[]> => ipcRenderer.invoke('post:save-images', images),
  // ディスクにあるファイルか（スクリーンショットなどの画像データではないか）。パスは画面に渡さない
  isDiskFile: (file: File): boolean => webUtils.getPathForFile(file) !== '',
  onContentChanged: (callback: (content: string) => void) => {
    ipcRenderer.on('post:content-changed', (_e, content: string) => callback(content));
  },
  // 右クリックメニューで付箋の色が選ばれた
  onColorChanged: (callback: (color: PostColor) => void) => {
    ipcRenderer.on('post:color-changed', (_e, color: PostColor) => callback(color));
  },
  // ヘッダーにマウスが乗ったか、外れたか（ドラッグ領域なので、画面では分からない）
  onHeaderHover: (callback: (hovered: boolean) => void) => {
    ipcRenderer.on('post:header-hover', (_e, hovered: boolean) => callback(hovered));
  },
  // フォントを選ぶ画面で、この付箋のフォントが変わった
  onFontChanged: (callback: (font: PostFont) => void) => {
    ipcRenderer.on('post:font-changed', (_e, font: PostFont) => callback(font));
  },
  // 右クリックメニューの「プレビューモード」が選ばれた
  onShowPreview: (callback: () => void) => {
    ipcRenderer.on('post:show-preview', () => callback());
  }
};

export type MarkitApi = typeof api;

contextBridge.exposeInMainWorld('markit', api);
