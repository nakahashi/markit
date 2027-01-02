import type {PostFont} from './types';

// 種類が「標準」で、大きさが 14px の、変えられないフォント（初期フォント）。
// 種類の中身は src/renderer/style.scss の $editor-font
export const INITIAL_FONT: Readonly<PostFont> = {family: null, size: 14};

// 選べる文字の大きさ（px）
export const FONT_SIZES: readonly number[] = [10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48];

// 状態ファイルや画面から受け取ったフォントを確かめる。おかしい項目（種類か大きさ）だけを、初期フォントの値にする
export function parseFont(value: unknown): PostFont {
  const {family, size} = (value ?? {}) as Partial<Record<keyof PostFont, unknown>>;
  return {
    family: typeof family === 'string' && family !== '' ? family : INITIAL_FONT.family,
    size: typeof size === 'number' && FONT_SIZES.includes(size) ? size : INITIAL_FONT.size
  };
}
