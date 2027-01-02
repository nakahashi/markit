// Windows の配布版に入るファイルとフォルダの一覧を、配布版の中に書き出す（npm run pac:win の最後に実行する）。
// アプリの更新で、markit のフォルダに利用者のファイルが混ざっていないかを見分けるのに使う（src/main/update-win.ts）
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../lib/bin/markit-win32-x64');
const list = path.join(root, 'resources/markit-files.txt');

// 一覧そのものも一覧に入れる
fs.writeFileSync(list, '');
const entries = fs.readdirSync(root, {recursive: true}).map((entry) => entry.replaceAll('\\', '/'));
fs.writeFileSync(list, `${entries.join('\n')}\n`);
