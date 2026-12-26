import {defineConfig} from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// src/main, src/preload, src/renderer をそれぞれ out/ 配下へビルドする。
// preload と renderer は、付箋の画面（index）と設定の画面（settings）の 2 つずつ
export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, 'src/preload/index.ts'),
          settings: path.resolve(__dirname, 'src/preload/settings.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    build: {
      rolldownOptions: {
        input: {
          index: path.resolve(__dirname, 'src/renderer/index.html'),
          settings: path.resolve(__dirname, 'src/renderer/settings.html')
        }
      }
    }
  }
});
