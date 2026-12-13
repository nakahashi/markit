import {contextBridge, ipcRenderer} from 'electron';

// レンダラー（付箋の画面）に公開するAPI。
// どの付箋かはメインプロセス側で送信元ウィンドウから判断する。
contextBridge.exposeInMainWorld('markit', {
  init: () => ipcRenderer.invoke('post:init'),
  save: (content) => ipcRenderer.send('post:save', content),
  setAutoResize: (autoResize) => ipcRenderer.send('post:set-auto-resize', autoResize),
  growHeight: (delta) => ipcRenderer.send('post:grow-height', delta),
  show: () => ipcRenderer.send('post:show'),
  addPost: () => ipcRenderer.send('add-post'),
  removePost: () => ipcRenderer.send('remove-post'),
  onContentChanged: (callback) => {
    ipcRenderer.on('post:content-changed', (_e, content) => callback(content));
  }
});
