import {defineConfig} from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// npm run dev のときだけ CSP を緩める。Vite がスタイルを <style> で挿入し、変更を WebSocket で受け取るため。
// ビルドした HTML は、書いてあるとおりの厳しい CSP のままになる
const devCsp = {
  name: 'dev-csp',
  apply: 'serve' as const,
  transformIndexHtml: (html: string) =>
    html.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'; connect-src 'self'")
};

// src/main, src/preload, src/renderer をそれぞれ out/ 配下へビルドする。
// preload と renderer は、付箋（index）・設定（settings）・フォントを選ぶ画面（font）・メニュー（menu）の 4 つずつ
export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, 'src/preload/index.ts'),
          settings: path.resolve(__dirname, 'src/preload/settings.ts'),
          font: path.resolve(__dirname, 'src/preload/font.ts'),
          menu: path.resolve(__dirname, 'src/preload/menu.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react(), devCsp],
    resolve: {
      alias: {
        // ブラウザ向けの版は document を使うので、Worker（src/renderer/preview-worker.ts）で動かない。使わない版に揃える
        'decode-named-character-reference': path.resolve(__dirname, 'node_modules/decode-named-character-reference/index.js')
      }
    },
    build: {
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, 'src/renderer/index.html'),
          settings: path.resolve(__dirname, 'src/renderer/settings.html'),
          font: path.resolve(__dirname, 'src/renderer/font.html'),
          menu: path.resolve(__dirname, 'src/renderer/menu.html')
        }
      }
    }
  }
});
