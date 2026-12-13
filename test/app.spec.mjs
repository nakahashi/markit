import {_electron as electron} from 'playwright-core';
import {expect} from 'chai';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const postsFolder = path.join(root, 'posts');

describe('app', function () {
  this.timeout(60000);

  let app;

  beforeEach(async () => {
    app = await electron.launch({args: [root]});
  });

  afterEach(async () => {
    await app?.close();
  });

  it('起動できること', async () => {
    await app.evaluate(({app}) => app.whenReady());
    expect(await app.evaluate(({app}) => app.isReady())).to.equal(true);
  });

  it('付箋の内容が表示されること', async function () {
    const files = fs.readdirSync(postsFolder)
      .filter((f) => fs.statSync(path.join(postsFolder, f)).isFile() && !f.startsWith('.'));
    if (files.length === 0) {
      this.skip();
    }

    const window = await app.firstWindow();
    const editor = window.locator('#editor');
    await editor.waitFor();
    expect(await editor.count()).to.equal(1);
  });
});
