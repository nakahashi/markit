import {net, protocol} from 'electron';
import {pathToFileURL} from 'url';
import path from 'path';
import fs from 'fs';
import {POST_IMAGE_SCHEME} from '../shared/types';
import {isInside, realPathInside} from './inside';

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

// プレビューの画像を読み込む専用の URL（post-image:）を使えるようにする。app の ready より前に呼ぶ
export function registerPostImageScheme() {
  protocol.registerSchemesAsPrivileged([{scheme: POST_IMAGE_SCHEME, privileges: {standard: true, secure: true}}]);
}

// post-image: の URL に、付箋フォルダの中の画像だけを返す。app の ready より後に呼ぶ
export function handlePostImage(getFolder: () => string) {
  protocol.handle(POST_IMAGE_SCHEME, async (request) => {
    const file = findImage(getFolder(), new URL(request.url).searchParams.get('src') ?? '');
    return file ? net.fetch(pathToFileURL(file).href) : new Response(null, {status: 404});
  });
}

// Markdown に書かれた画像の場所（付箋フォルダからの相対パスか絶対パス）から、読み込んでよいファイルを探す
function findImage(folder: string, src: string): string | null {
  try {
    const fullPath = path.resolve(folder, decodeURIComponent(src));
    // Windows では、//サーバー/共有 のファイルは調べるだけでもサーバーに接続するので、ファイルに触れる前にパスで外す
    if (!isInside(folder, fullPath)) {
      return null;
    }
    const real = realPathInside(folder, fullPath);
    return real && IMAGE_FILE.test(real) && fs.statSync(real).isFile() ? real : null;
  } catch {
    // ファイルがない、パスとして正しくないなど
    return null;
  }
}
