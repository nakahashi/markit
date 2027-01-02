import type {MarkitApi} from '../preload';
import type {FontApi} from '../preload/font';
import type {MenuApi} from '../preload/menu';
import type {SettingsApi} from '../preload/settings';

declare global {
  interface Window {
    // preload で公開されたAPI（付箋の画面）
    markit: MarkitApi;
    // preload で公開されたAPI（設定の画面）
    markitSettings: SettingsApi;
    // preload で公開されたAPI（フォントを選ぶ画面）
    markitFont: FontApi;
    // パソコンに入っているフォントの一覧。TypeScript の標準の型にはまだない
    queryLocalFonts: () => Promise<{family: string}[]>;
    // preload で公開されたAPI（付箋がないときのメニューのウィンドウ）
    markitMenu: MenuApi;
  }
}
