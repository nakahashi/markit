import {contextBridge, ipcRenderer} from 'electron';

// メニューのウィンドウに公開するAPI。操作はメインプロセスが行う
const api = {
  newPost: () => ipcRenderer.send('menu:new-post'),
  // 「アーカイブから戻す」のメニューを出す
  restore: () => ipcRenderer.send('menu:restore'),
  openSettings: () => ipcRenderer.send('menu:settings'),
  quit: () => ipcRenderer.send('menu:quit')
};

export type MenuApi = typeof api;

contextBridge.exposeInMainWorld('markitMenu', api);
