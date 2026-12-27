import path from 'path';
import fs from 'fs';

// fullPath が folder の中（サブフォルダも含む）にあるかを、書かれているパスだけで調べる
export function isInside(folder: string, fullPath: string): boolean {
  const relative = path.relative(folder, fullPath);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// シンボリックリンクをたどった本当の場所が、folder の中にあればそのパスを、なければ null を返す。
// ファイルがないときは例外になる
export function realPathInside(folder: string, fullPath: string): string | null {
  // native は大文字小文字も実際の名前に揃えるので、書き方の違いで外と間違えない
  const real = fs.realpathSync.native(fullPath);
  return isInside(fs.realpathSync.native(folder), real) ? real : null;
}
