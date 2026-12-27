import {contextBridge, ipcRenderer} from 'electron';
import type {PostInit} from '../shared/types';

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
  trashPost: () => ipcRenderer.send('trash-post'),
  // プレビューのリンクを開く（http / https だけ既定のブラウザで開く）
  openLink: (url: string) => ipcRenderer.send('post:open-link', url),
  onContentChanged: (callback: (content: string) => void) => {
    ipcRenderer.on('post:content-changed', (_e, content: string) => callback(content));
  }
};

export type MarkitApi = typeof api;

contextBridge.exposeInMainWorld('markit', api);
