import {contextBridge, ipcRenderer} from 'electron';
import type {PostColor, PostFont, Settings} from '../shared/types';

// 設定の画面に公開するAPI。設定の読み書きはメインプロセスが行う
const api = {
  get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  // 付箋フォルダを選ぶダイアログを出す。選んだら付箋フォルダを変え、変わった設定が onChanged に届く
  selectFolder: () => ipcRenderer.send('settings:select-folder'),
  openFolder: () => ipcRenderer.send('settings:open-folder'),
  cleanUnusedImages: () => ipcRenderer.send('settings:clean-unused-images'),
  setConfirmPermanentDelete: (confirm: boolean) => ipcRenderer.send('settings:set-confirm-permanent-delete', confirm),
  setNewPostColor: (color: PostColor) => ipcRenderer.send('settings:set-new-post-color', color),
  setNewPostFont: (font: PostFont) => ipcRenderer.send('settings:set-new-post-font', font),
  // 設定の画面の外（削除の確認ダイアログなど）で設定が変わったときにも届く
  onChanged: (callback: (settings: Settings) => void) => {
    ipcRenderer.on('settings:changed', (_e, settings: Settings) => callback(settings));
  }
};

export type SettingsApi = typeof api;

contextBridge.exposeInMainWorld('markitSettings', api);
