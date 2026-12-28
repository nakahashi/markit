import {app} from 'electron';

// 画面を配る Vite の開発サーバーの URL。npm run dev（electron-vite dev）のときだけ入る。
// 配布版では環境変数を無視する。ほかのプログラムが指定した URL を付箋の画面として開くと、
// そのページに preload の API が公開され、付箋を書き換えられてしまうため
export const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
