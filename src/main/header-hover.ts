import {screen, type BrowserWindow, type Point, type Rectangle} from 'electron';
import {HEADER_HEIGHT} from '../shared/types';

// カーソルの位置を調べる間隔（ミリ秒）。付箋の近くにないあいだは、負荷を抑えるために間を空ける。
// NEAR_INTERVAL は、ボタンを消すまでの待ち時間（style.scss の $hide-delay）より短くする
const NEAR_INTERVAL = 100;
const FAR_INTERVAL = 300;

// 付箋からこの距離までを「近く」とみなす
const NEAR_DISTANCE = 100;

// マウスがヘッダーの上にあるかを調べて、付箋の画面に知らせる。
// ヘッダーはウィンドウを動かすためのドラッグ領域で、マウスの動きがページに届かず、CSS の :hover が効かないため。
// 本文の上では :hover が効くので、ここでは扱わない
class HeaderHover {
  // 付箋のウィンドウ。後ろにあるものほど手前に表示されている
  #windows: BrowserWindow[] = [];
  // ヘッダーにマウスが乗っている付箋
  #hovered: BrowserWindow | null = null;
  #timer: NodeJS.Timeout | undefined;

  add(window: BrowserWindow) {
    this.#windows.push(window);
    window.on('focus', () => this.raise(window));
    window.on('closed', () => {
      this.#windows = this.#windows.filter((w) => w !== window);
      if (this.#hovered === window) {
        this.#hovered = null;
      }
      if (this.#windows.length === 0) {
        clearTimeout(this.#timer);
        this.#timer = undefined;
      }
    });
    this.#timer ??= setTimeout(this.#check, FAR_INTERVAL);
  }

  // 付箋を手前に出したときに呼ぶ。付箋が重なっているところで、どれにマウスが乗っているかを決めるのに使う
  raise(window: BrowserWindow) {
    if (this.#windows.includes(window)) {
      this.#windows = [...this.#windows.filter((w) => w !== window), window];
    }
  }

  #check = () => {
    const cursor = screen.getCursorScreenPoint();
    const shown = this.#windows.filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
    // 重なっているときは、いちばん手前の付箋だけを見る
    const top = shown.findLast((w) => contains(w.getBounds(), cursor));
    this.#setHovered(top && cursor.y < top.getBounds().y + HEADER_HEIGHT ? top : null);

    const near = shown.some((w) => contains(w.getBounds(), cursor, NEAR_DISTANCE));
    this.#timer = setTimeout(this.#check, near ? NEAR_INTERVAL : FAR_INTERVAL);
  };

  #setHovered(window: BrowserWindow | null) {
    if (this.#hovered === window) {
      return;
    }
    for (const [target, hovered] of [[this.#hovered, false], [window, true]] as const) {
      if (target && !target.isDestroyed()) {
        target.webContents.send('post:header-hover', hovered);
      }
    }
    this.#hovered = window;
  }
}

// 点が長方形（上下左右に margin だけ広げたもの）の中にあるか
function contains({x, y, width, height}: Rectangle, point: Point, margin = 0): boolean {
  return point.x >= x - margin && point.x < x + width + margin
    && point.y >= y - margin && point.y < y + height + margin;
}

export const headerHover = new HeaderHover();
