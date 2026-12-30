import path from 'path';
import fs from 'fs';
import {IMAGE_FILE, MAX_IMAGE_SIZE, type ImageInput} from '../shared/types';
import {formatDate} from './format-date';
import {realPathInside} from './inside';

// 付箋に入れた画像を置く、付箋フォルダの下のフォルダ
const IMAGES_FOLDER = 'images';

// アーカイブした付箋を置く、付箋フォルダの下のフォルダ
const ARCHIVE_FOLDER = 'archive';

// 付箋の内容に書かれた、アプリが付ける形の名前の画像。自分で置いた画像を消さないよう、この形のものだけを片付ける
const SAVED_IMAGE = /images[/\\](\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico))(?!\w)/gi;

// アプリが付ける画像のファイル名全体
const SAVED_IMAGE_NAME = /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

// これより大きいファイルは、先頭に NUL があればバイナリ（動画など）とみなして、画像が書かれているかを調べない
const MAX_SEARCH_SIZE = 1024 * 1024;
const BINARY_CHECK_SIZE = 8192;

// 画像を付箋フォルダの images/ に保存し、付箋に書く相対パスを返す。保存できないときは例外になる
export function saveImage(folder: string, {name, data}: ImageInput): string {
  if (!IMAGE_FILE.test(name)) {
    throw new Error('対応していない形式です。PNG・JPEG・GIF・WebP・AVIF・SVG・BMP・ICO の画像を入れられます。');
  }
  if (!data || data.byteLength > MAX_IMAGE_SIZE) {
    throw new Error(`${MAX_IMAGE_SIZE / 1024 / 1024}MB を超えています。`);
  }
  const imagesFolder = path.join(folder, IMAGES_FOLDER);
  fs.mkdirSync(imagesFolder, {recursive: true});
  if (realPathInside(folder, imagesFolder) === null) {
    throw new Error(`${IMAGES_FOLDER} フォルダが、付箋フォルダの外へのリンクになっています。`);
  }

  const base = formatDate(new Date());
  const ext = path.extname(name).toLowerCase();
  for (let i = 1; ; i++) {
    const file = `${base}${i === 1 ? '' : `-${i}`}${ext}`;
    if (writeNewFile(path.join(imagesFolder, file), data)) {
      return `${IMAGES_FOLDER}/${file}`;
    }
  }
}

// 新しいファイルに書き込む。同じ名前のファイルがあれば、上書きせずに false を返す
function writeNewFile(fullPath: string, data: Uint8Array): boolean {
  let fd: number;
  try {
    fd = fs.openSync(fullPath, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false;
    }
    throw error;
  }
  try {
    fs.writeFileSync(fd, data);
  } catch (error) {
    // 空き容量が足りないときなどに、途中まで書いたファイルを残さない
    fs.rmSync(fullPath, {force: true});
    throw error;
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

// 付箋を完全に削除するときの、その付箋に書かれている取り込み画像（フルパス）の分け方
export interface PostImages {
  // 一緒に消す画像
  remove: string[];
  // ほかで使っているので残す画像
  shared: string[];
  // 読めないファイルがあって、ほかで使っているかを確かめられないので残す画像
  unknown: string[];
}

// 付箋（fullPath）に書かれている取り込み画像を、消すものと残すものに分ける。
// contents は付箋の内容（保存していない編集も含む）、otherDrafts はほかの付箋の保存していない編集
export function findPostImages(fullPath: string, contents: string[], otherDrafts: string[]): PostImages {
  const result: PostImages = {remove: [], shared: [], unknown: []};
  const folder = path.dirname(fullPath);
  const images = findSavedImages(folder, contents.join('\n'));
  // 付箋がシンボリックリンクのときは、画像を書いたリンク先のファイルが残るので、画像も残す
  if (images.length === 0 || isSymbolicLink(fullPath)) {
    return result;
  }

  const others = readOthers(folder, fullPath);
  const texts = [...others.texts, ...otherDrafts].map((text) => text.toLowerCase());
  for (const image of images) {
    const name = path.basename(image).toLowerCase();
    if (texts.some((text) => text.includes(name))) {
      result.shared.push(image);
    } else if (others.unreadable) {
      result.unknown.push(image);
    } else {
      result.remove.push(image);
    }
  }
  return result;
}

// content に書かれていて、実際に images/ の直下にある取り込み画像を探す
function findSavedImages(folder: string, content: string): string[] {
  const imagesFolder = path.join(folder, IMAGES_FOLDER);
  // 大文字小文字の書き方だけが違うものは、同じ画像とみなす
  const names = new Map([...content.matchAll(SAVED_IMAGE)].map(([, name]) => [name.toLowerCase(), name]));
  try {
    if (names.size === 0 || realPathInside(folder, imagesFolder) === null) {
      return [];
    }
  } catch {
    // images/ がないとき
    return [];
  }
  return [...names.values()]
    .map((name) => path.join(imagesFolder, name))
    .filter((image) => fs.lstatSync(image, {throwIfNoEntry: false})?.isFile());
}

function isSymbolicLink(fullPath: string): boolean {
  return fs.lstatSync(fullPath, {throwIfNoEntry: false})?.isSymbolicLink() ?? false;
}

// 付箋フォルダの直下と archive/ にある、fullPath 以外のファイルの中身を読む
function readOthers(folder: string, fullPath: string): {texts: string[]; unreadable: boolean} {
  const texts: string[] = [];
  let unreadable = false;
  // 調べる前になくなったファイルやフォルダは、使っていないとみなす。それ以外の理由で読めないときは覚えておく
  const attempt = (read: () => void) => {
    try {
      read();
    } catch (error) {
      unreadable ||= (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  };
  for (const dir of [folder, path.join(folder, 'archive')]) {
    attempt(() => {
      for (const file of fs.readdirSync(dir)) {
        const other = path.join(dir, file);
        if (other !== fullPath) {
          attempt(() => texts.push(readForSearch(other)));
        }
      }
    });
  }
  return {texts, unreadable};
}

// 画像のファイル名（ASCII）を探すために、ファイルの中身を読む。
// UTF-8 ではないテキストも調べられるよう 1 バイトずつ文字にし、UTF-16 のために NUL は除く
function readForSearch(fullPath: string): string {
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    return '';
  }
  if (stat.size > MAX_SEARCH_SIZE && readHead(fullPath, BINARY_CHECK_SIZE).includes(0)) {
    return '';
  }
  return fs.readFileSync(fullPath).toString('latin1').replaceAll('\0', '');
}

// ファイルの先頭の size バイトだけを読む
export function readHead(fullPath: string, size: number): Uint8Array {
  const fd = fs.openSync(fullPath, 'r');
  try {
    const buffer = Buffer.alloc(size);
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, size, 0));
  } finally {
    fs.closeSync(fd);
  }
}

// 使っていない取り込み画像の調べた結果
export interface UnusedImages {
  // どこからも使われていない画像（フルパス）
  remove: string[];
  // 読めずに、使われているか確かめられなかったファイル。1 つでもあれば remove は空
  unreadable: string[];
  // remove の合計サイズ（バイト）
  size: number;
}

// images/ の直下にある取り込み画像のうち、付箋フォルダの中のどのファイルにも名前が書かれていないものを探す。
// サブフォルダのファイルも調べる（Vault のノートなどから使われていることがあるため）。
// drafts は開いている付箋の保存していない編集
export function findUnusedImages(folder: string, drafts: string[]): UnusedImages {
  const result: UnusedImages = {remove: [], unreadable: [], size: 0};
  const imagesFolder = path.join(folder, IMAGES_FOLDER);
  let candidates: string[];
  try {
    if (realPathInside(folder, imagesFolder) === null) {
      return result;
    }
    candidates = fs.readdirSync(imagesFolder).filter((name) => SAVED_IMAGE_NAME.test(name));
  } catch {
    // images/ がないとき
    return result;
  }
  const unused = new Map(candidates.map((name) => [name.toLowerCase(), name]));
  const forget = (text: string) => {
    const lower = text.toLowerCase();
    for (const key of unused.keys()) {
      if (lower.includes(key)) {
        unused.delete(key);
      }
    }
  };
  drafts.forEach(forget);

  // 調べたフォルダの実体のパス。archive/ が付箋フォルダ自身へのリンクなどのとき、同じフォルダを繰り返し調べない
  const visited = new Set<string>();
  const visit = (dir: string, top: boolean) => {
    let entries: fs.Dirent[];
    try {
      const real = fs.realpathSync(dir);
      if (visited.has(real)) {
        return;
      }
      visited.add(real);
      entries = fs.readdirSync(dir, {withFileTypes: true});
    } catch (error) {
      // 調べる前になくなったフォルダは、使っていないとみなす
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        result.unreadable.push(path.relative(folder, dir) || path.basename(folder));
      }
      return;
    }
    for (const entry of entries) {
      if (unused.size === 0) {
        return;
      }
      const full = path.join(dir, entry.name);
      let isDirectory = entry.isDirectory();
      // archive/ だけは、フォルダへのリンクでもリンク先をたどる（それ以外のリンクのフォルダはたどらない）
      if (top && entry.name === ARCHIVE_FOLDER && entry.isSymbolicLink()) {
        try {
          isDirectory = fs.statSync(full).isDirectory();
        } catch (error) {
          // リンク先がないときは、使っていないとみなす
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            result.unreadable.push(path.relative(folder, full));
          }
          continue;
        }
      }
      if (isDirectory) {
        // images/ の中の画像は、付箋ではない
        if (!(top && entry.name === IMAGES_FOLDER)) {
          visit(full, false);
        }
        continue;
      }
      try {
        forget(readForSearch(full));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          result.unreadable.push(path.relative(folder, full));
        }
      }
    }
  };
  visit(folder, true);

  if (result.unreadable.length > 0) {
    return result;
  }
  for (const name of unused.values()) {
    const image = path.join(imagesFolder, name);
    const stat = fs.lstatSync(image, {throwIfNoEntry: false});
    if (stat?.isFile()) {
      result.remove.push(image);
      result.size += stat.size;
    }
  }
  return result;
}

// 画像を、ゴミ箱を通さずに消す。消せなかったものを返す
export function removeImages(images: string[]): string[] {
  return images.filter((image) => {
    try {
      fs.rmSync(image, {force: true});
      return false;
    } catch {
      return true;
    }
  });
}
