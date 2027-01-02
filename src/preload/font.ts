import {contextBridge, ipcRenderer} from 'electron';
import type {PostFont} from '../shared/types';

// フォントを選ぶ画面に公開するAPI。どの付箋のフォントかは、メインプロセスが覚えている
const api = {
  get: (): Promise<PostFont> => ipcRenderer.invoke('font:get'),
  set: (font: PostFont) => ipcRenderer.send('font:set', font)
};

export type FontApi = typeof api;

contextBridge.exposeInMainWorld('markitFont', api);
