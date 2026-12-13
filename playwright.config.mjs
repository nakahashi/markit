import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './test',
  // Electron アプリを丸ごと起動するので並列にはしない
  workers: 1,
  timeout: 60_000,
  reporter: 'list'
});
