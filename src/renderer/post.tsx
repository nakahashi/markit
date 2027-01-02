import React, {type ChangeEvent, type ClipboardEvent, type CSSProperties, type DragEvent, type FocusEvent, type KeyboardEvent, type MouseEvent} from 'react';
import {createRoot} from 'react-dom/client';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import 'highlight.js/styles/github.css';
import './style.scss';
import {INITIAL_FONT} from '../shared/font';
import {DEFAULT_POST_COLOR, IMAGE_FILE, MAX_IMAGE_SIZE, type PostFont} from '../shared/types';
import {appendBlock, editOnEnter, imageMarkdown, toggleTask} from './markdown-edit';
import {Preview} from './preview';

// preload で公開されたAPI（ファイル操作やウィンドウ操作はメインプロセスが行う）
const markit = window.markit;

// 付箋の色を変える。色ごとの配色は colors.scss にある
function applyColor(color: string) {
  document.documentElement.dataset.color = color;
}

interface PostProps {}

// 画像のファイルか。入れられない形式（HEIC など）も、そのことを知らせるために含める
function isImage(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_FILE.test(file.name) || /\.(heic|heif|tiff?)$/i.test(file.name);
}

// 貼り付けた内容から、付箋に入れる画像を選ぶ。文字として貼り付けるときは空になる
function pastedImages(data: DataTransfer): File[] {
  const images = [...data.files].filter(isImage);
  // Finder でコピーしたファイルにはファイル名の文字も付くので、画像を優先する。
  // 表計算ソフトのセルなど、画像データと文字の両方があるときは、文字を貼り付ける
  return images.some((file) => markit.isDiskFile(file)) || !data.getData('text/plain') ? images : [];
}

// テキストエリアのカーソルの行が見える位置まで、スクロールする。すでに見えているときは動かさない。
// execCommand で入れた文字や setSelectionRange ではカーソルまでスクロールされないので、同じ見た目の鏡の要素で行の位置を測る
function scrollCaretIntoView(textarea: HTMLTextAreaElement) {
  const style = getComputedStyle(textarea);
  const mirror = document.createElement('div');
  for (const name of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
    'tabSize', 'textIndent', 'textTransform', 'wordSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const) {
    mirror.style[name] = style[name];
  }
  Object.assign(mirror.style, {
    position: 'absolute',
    visibility: 'hidden',
    top: '0',
    left: '0',
    width: `${textarea.clientWidth}px`,
    border: '0',
    // 幅は、スクロールバーを除いた入力欄の内側（余白を含む）に合わせる
    boxSizing: 'border-box',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  });
  mirror.textContent = `${textarea.value.slice(0, textarea.selectionEnd)}​`;
  document.body.appendChild(mirror);
  const paddingTop = parseFloat(style.paddingTop) || 0;
  const paddingBottom = parseFloat(style.paddingBottom) || 0;
  const fontSize = parseFloat(style.fontSize) || 16;
  const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.2;
  const bottom = mirror.offsetHeight;
  mirror.remove();
  const top = bottom - paddingBottom - lineHeight;
  if (bottom > textarea.scrollTop + textarea.clientHeight) {
    textarea.scrollTop = bottom - textarea.clientHeight;
  } else if (top - paddingTop < textarea.scrollTop) {
    textarea.scrollTop = Math.max(0, top - paddingTop);
  }
}

// Markdown マーク（https://github.com/dcurtis/markdown-mark 、CC0）。色は文字色に合わせる
function MarkdownIcon() {
  return (
    <svg className="markdown-icon" viewBox="0 0 208 128" role="img" aria-label="Markdown">
      <rect width="198" height="118" x="5" y="5" ry="10" fill="none" stroke="currentColor" strokeWidth="10"/>
      <path d="M30 98V30h20l20 25 20-25h20v68H90V59L70 84 50 59v39zm125 0l-30-33h20V30h20v35h20z" fill="currentColor"/>
    </svg>
  );
}

// テキストファイルのマーク。Markdown マークと同じ枠の中に「TXT」と書く。色は文字色に合わせる
function TextIcon() {
  return (
    <svg className="text-icon" viewBox="0 0 208 128" role="img" aria-label="Text">
      <rect width="198" height="118" x="5" y="5" ry="10" fill="none" stroke="currentColor" strokeWidth="10"/>
      <path d="M30 39h40M50 39v59M88 30l32 68M120 30l-32 68M138 39h40M158 39v59" fill="none" stroke="currentColor" strokeWidth="18"/>
    </svg>
  );
}

interface PostViewState {
  content: string;
  autoResize: boolean;
  fileName: string | null;
  // Markdown のファイルか。ヘッダーのファイル名の前に Markdown マークを出し、編集していないあいだはプレビューで表示する
  markdown: boolean;
  // テキストファイル（.txt）か。ヘッダーのファイル名の前にテキストのマークを出す
  text: boolean;
  // 入力欄で編集しているか。Markdown のファイルでは、編集していないあいだプレビューを表示する
  editing: boolean;
  // ヘッダーにマウスが乗っているか。ヘッダーでは CSS の :hover が効かないので、メインプロセスから知らせてもらう
  headerHovered: boolean;
  font: PostFont;
}

// ウィンドウにフォーカスが来てから、この時間内に押したクリックはフォーカスのためのクリックとみなす（ミリ秒）
const ACTIVATION_CLICK_MS = 100;

// Cmd などの修飾キーと一緒に押したか
function hasModifier(event: Pick<globalThis.KeyboardEvent, 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>): boolean {
  return event.shiftKey || event.altKey || event.metaKey || event.ctrlKey;
}

const TEXTAREA_STYLE = {
  hidden: { overflow: 'hidden' },
  auto: { overflow: 'auto' },
} as const;

// 本文（入力欄とプレビュー）に付けるフォントのスタイル。「標準」のときの種類は style.scss で決める
function fontStyle({family, size}: PostFont): CSSProperties {
  const style: CSSProperties & {'--post-font-family'?: string} = {fontSize: size};
  if (family !== null) {
    style['--post-font-family'] = `"${CSS.escape(family)}"`;
  }
  return style;
}

class Post extends React.Component<PostProps, PostViewState> {
  #height = 0;
  // ウィンドウにフォーカスが来た時刻（event.timeStamp）
  #focusedAt = -Infinity;
  // プレビューで押したクリックが、ウィンドウにフォーカスを移すためのものか
  #activationClick = false;
  // プレビューから編集に戻すのに使ったキー。押したままのあいだ、入力欄に文字が入らないようにする
  #switchKey: string | null = null;
  // この付箋の中の文字や画像をドラッグしているところか
  #draggingInside = false;

  state: PostViewState = {
    content: '',
    autoResize: false,
    fileName: null,
    markdown: false,
    text: false,
    editing: false,
    headerHovered: false,
    font: INITIAL_FONT,
  };

  componentDidMount() {
    void this.setup();
  }

  // 初期内容を読み込んでから表示する（読み込み前に表示するとちらつくため）
  async setup() {
    const {content, autoResize, color, fileName, markdown, text, isNew, font} = await markit.init();
    // タスクバーなどに出るウィンドウの名前
    document.title = fileName ?? 'markit';
    this.setState({ content, autoResize, fileName, markdown, text, font });
    // 開発時に画面を読み込み直すと、URL の色は変える前のものなので合わせ直す
    applyColor(color);
    markit.onColorChanged(applyColor);
    markit.onContentChanged(this.handleFileUpdate);
    markit.onFontChanged(this.handleFontChange);
    markit.onHeaderHover((headerHovered) => this.setState({ headerHovered }));
    markit.onShowPreview(() => this.leaveEditor());

    // プレビュー中はどこにもフォーカスがないことが多いので、ウィンドウで受ける。
    // 押したままのキーを入力欄の処理より先に止められるよう、capture にする
    window.addEventListener('keydown', this.handleWindowKeyDown, {capture: true});
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('focus', (event) => {
      this.#focusedAt = event.timeStamp;
    });
    this.#height = window.innerHeight;
    // 新しく作った付箋は、クリックせずに入力を始められるようにする。1 文字目から入力できるよう、表示する前に当てておく
    if (isNew && content === '') {
      document.getElementById('editor')?.focus();
    }
    markit.show();
  }

  componentDidUpdate(_prevProps: PostProps, prevState: PostViewState) {
    if (prevState.autoResize !== this.state.autoResize) {
      markit.setAutoResize(this.state.autoResize);
    }
    // プレビューから編集に戻ったら、そのまま入力できるようにする
    if (!prevState.editing && this.state.editing) {
      document.getElementById('editor')?.focus();
    }
  }

  // プレビューを表示するか。内容が空のときは、クリックする場所がなくならないよう入力欄のままにする
  get showsPreview(): boolean {
    const {markdown, content, editing} = this.state;
    return markdown && content !== '' && !editing;
  }

  // プレビュー中に Enter かスペースを押すと、編集に戻る
  handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
    if (event.repeat && event.key === this.#switchKey) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    this.#switchKey = null;
    if (!this.showsPreview || (event.key !== 'Enter' && event.key !== ' ') || event.isComposing || hasModifier(event)) {
      return;
    }
    // リンクを開く Enter と、チェックを切り替えるスペースは、ブラウザの動きに任せる（クリックとして届く）
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(event.key === 'Enter' ? 'a' : 'input[type="checkbox"]')) {
      return;
    }
    event.preventDefault();
    this.#switchKey = event.key;
    this.setState({ editing: true });
  }

  // 入力欄からフォーカスを外して、保存してプレビューにする（handleBlur が呼ばれる）。
  // 内容が空のときはプレビューにならないので、入力を続けられるようそのままにする
  leaveEditor() {
    if (this.state.markdown && this.state.content !== '') {
      document.getElementById('editor')?.blur();
    }
  }

  handleFileUpdate = (content: string) => {
    // 空文字も「外で中身を全部消した」変更なので、そのまま表示に反映する。
    // 以前はここで空文字を捨てていたため、表示に前の内容が残り、フォーカスを外すとそれで上書きしていた。
    // ファイルを読めなかったときはメインプロセスが送ってこないので、ここで空文字を特別扱いする必要はない
    this.setState({ content });
  }

  // 内容が収まらなくなったときは、入力したときと同じように高さを広げる
  handleFontChange = (font: PostFont) => {
    this.setState({ font }, () => {
      const textarea = document.getElementById('editor');
      if (textarea instanceof HTMLTextAreaElement) {
        this.growToFit(textarea);
      }
    });
  }

  handleResize = () => {
    // scrollHeight: 入力内容全体
    // offsetHeight: 要素の大きさ
    const textarea = document.getElementById('editor');
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return;
    }
    const areaContentDiff = textarea.scrollHeight - textarea.offsetHeight;
    const resizeDiff = window.innerHeight - this.#height;
    if (resizeDiff < 0 && areaContentDiff > 0) {
      this.setState({ autoResize: false });
    } else if (resizeDiff > 0 && areaContentDiff <= 0) {
      this.setState({ autoResize: true });
    }

    this.#height = window.innerHeight;
  }

  // プレビューを通らずに入力欄にフォーカスが来たとき（内容が空の付箋など）も編集中にする。
  // 編集中にしないと、1 文字入力した時点でプレビューに切り替わり、入力欄が隠れてフォーカスが外れてしまう
  handleFocus = () => {
    if (!this.state.editing) {
      this.setState({ editing: true });
    }
  }

  handleBlur = (event: FocusEvent<HTMLTextAreaElement>) => {
    markit.save(event.target.value);
    this.setState({ editing: false });
  }

  // フォーカスのないウィンドウのチェックボックスをクリックしたときは、フォーカスが移るだけにする。
  // OS によって、フォーカスが移るのがマウスを押す前のことも後のこともあるので、両方を見る
  handlePreviewMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    this.#activationClick = !document.hasFocus() || event.timeStamp - this.#focusedAt < ACTIVATION_CLICK_MS;
  }

  handlePreviewClick = (event: MouseEvent<HTMLDivElement>) => {
    // リンクは付箋の中では開かず、ブラウザで開くようメインプロセスに頼む。編集には戻らない。
    // 開けないリンク（file: など）は href が空になっているので、そのままだと付箋を読み込み直してしまう
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest('a');
    if (link) {
      event.preventDefault();
      if (link.getAttribute('href')) {
        markit.openLink(link.href);
      }
      return;
    }
    // チェックボックスは編集に戻らず、ファイルの [ ] / [x] を書き換えて保存する
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      // 表示は書き換えた内容から描き直すので、ここでは切り替えない
      event.preventDefault();
      // スペースで押したときは、マウスを押していないので detail が 0 になる
      const byKey = event.detail === 0;
      // フォーカスを移すためのクリックでは、うっかり変えないよう、付け外しをしない。
      // 新しい内容を確かめているあいだは前のプレビューが出ていて、項目の位置がずれているかもしれないので、書き換えない
      if ((byKey || !this.#activationClick) && event.currentTarget.ariaBusy !== 'true') {
        this.toggleTask(target, byKey);
      }
      return;
    }
    // 文字を選んでコピーしようとしているときも、編集には戻らない
    if (window.getSelection()?.toString()) {
      return;
    }
    this.setState({ editing: true });
  }

  // keepFocus は、描き直したあとも同じチェックボックスにフォーカスを置くか（続けてスペースで切り替えられるように）
  toggleTask(checkbox: HTMLInputElement, keepFocus: boolean) {
    const offset = Number(checkbox.closest('li')?.dataset.offset);
    if (!Number.isInteger(offset)) {
      return;
    }
    const content = toggleTask(this.state.content, offset);
    if (content === null) {
      return;
    }
    this.setState({ content }, () => {
      if (keepFocus) {
        document.querySelector<HTMLElement>(`.preview li[data-offset="${offset}"] input`)?.focus();
      }
    });
    markit.save(content);
  }

  // 高さの自動調整がオンなら、内容が収まるようにウィンドウの高さを広げる
  growToFit(textarea: HTMLTextAreaElement) {
    const areaContentDiff = textarea.scrollHeight - textarea.offsetHeight;
    if (this.state.autoResize && areaContentDiff > 0) {
      markit.growHeight(areaContentDiff);
    }
  }

  handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const textarea = event.target;
    this.growToFit(textarea);
    this.setState({ content: textarea.value });
    // 保存はフォーカスを外したときだが、外さずに終了しても失わないようメインプロセスに渡しておく
    markit.saveDraft(textarea.value);
  }

  // Markdown の付箋では、Esc を押すとプレビューにする。リストの項目で Enter を押すと次の行も同じ記号で始め、コードブロックの開きで押すと閉じを足す
  handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // 日本語入力の確定の Enter や Shift+Enter などは、普通の改行にする。変換の取り消しの Esc ではプレビューにしない
    if (!this.state.markdown || event.nativeEvent.isComposing || hasModifier(event)) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.leaveEditor();
      return;
    }
    if (event.key !== 'Enter') {
      return;
    }
    const textarea = event.currentTarget;
    if (textarea.selectionStart !== textarea.selectionEnd) {
      return;
    }
    const edit = editOnEnter(textarea.value, textarea.selectionStart);
    if (!edit) {
      return;
    }
    event.preventDefault();
    // Cmd+Z で取り消せるよう、入力として書き換える（handleChange も呼ばれる）
    textarea.setSelectionRange(edit.from, edit.to);
    if (edit.text === '') {
      document.execCommand('delete');
    } else {
      document.execCommand('insertText', false, edit.text);
    }
    if (edit.cursor !== undefined) {
      textarea.setSelectionRange(edit.from + edit.cursor, edit.from + edit.cursor);
    }
    scrollCaretIntoView(textarea);
  }

  handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const images = this.state.markdown ? pastedImages(event.clipboardData) : [];
    if (images.length > 0) {
      event.preventDefault();
      void this.insertImages(images);
    }
  }

  handleDragStart = () => {
    this.#draggingInside = true;
  }

  handleDragEnd = () => {
    this.#draggingInside = false;
  }

  // 外からファイルをドラッグしているか。プレビューの画像を同じ付箋に落としても、増やさない
  isFileDrag(event: DragEvent): boolean {
    return !this.#draggingInside && event.dataTransfer.types.includes('Files');
  }

  handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (this.isFileDrag(event)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = this.state.markdown ? 'copy' : 'none';
    }
  }

  handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!this.isFileDrag(event)) {
      return;
    }
    event.preventDefault();
    const images = this.state.markdown ? [...event.dataTransfer.files].filter(isImage) : [];
    if (images.length > 0) {
      void this.insertImages(images);
    }
  }

  // 画像を付箋フォルダに保存して、編集中ならカーソルの位置に、そうでなければ内容の最後に入れる
  async insertImages(files: File[]) {
    const images = await Promise.all(files.map(async (file) => ({
      name: file.name,
      data: file.size > MAX_IMAGE_SIZE ? null : new Uint8Array(await file.arrayBuffer())
    })));
    const paths = await markit.saveImages(images);
    if (paths.length === 0) {
      return;
    }
    const text = imageMarkdown(paths);
    if (this.state.editing && document.activeElement?.id === 'editor') {
      // Cmd+Z で取り消せるよう、入力として入れる（handleChange も呼ばれる）
      document.execCommand('insertText', false, text);
      if (document.activeElement instanceof HTMLTextAreaElement) {
        scrollCaretIntoView(document.activeElement);
      }
      return;
    }
    const content = appendBlock(this.state.content, text);
    this.setState({ content });
    markit.save(content);
  }

  handlePlus = () => {
    markit.addPost();
  }

  handleArchive = () => {
    markit.archivePost();
  }

  render() {
    const textareaStyle = this.state.autoResize ? TEXTAREA_STYLE.hidden : TEXTAREA_STYLE.auto;
    const {fileName, font} = this.state;

    return (
      <div className={`post fix-height${this.state.headerHovered ? ' header-hovered' : ''}`}>
        <div className="header fix-width">
          <HeaderButton icon="fa-plus" label="新しい付箋" shortcutKey="N" onClick={this.handlePlus}/>
          <span className="file-label">
            {/* markit 付箋はファイル名を出さず、マークだけを出す */}
            {this.state.markdown && <MarkdownIcon/>}
            {this.state.text && <TextIcon/>}
            <span className="file-name" title={fileName ?? undefined}>
              {fileName}
            </span>
          </span>
          <HeaderButton icon="fa-archive" label="アーカイブ" shortcutKey="W" onClick={this.handleArchive}/>
        </div>
        <div className="body fix-height" style={fontStyle(font)} onDragStart={this.handleDragStart} onDragEnd={this.handleDragEnd}
          onDragOver={this.handleDragOver} onDrop={this.handleDrop}>
          {/* 高さの自動調整は入力欄の大きさで判断するので、プレビュー中も入力欄は隠すだけで残しておく */}
          <textarea id="editor" className={`fix-width fix-height${this.showsPreview ? ' hidden-editor' : ''}`}
            style={textareaStyle}
            value={this.state.content}
            onChange={this.handleChange}
            onKeyDown={this.handleKeyDown}
            onPaste={this.handlePaste}
            onFocus={this.handleFocus}
            onBlur={this.handleBlur}
          />
          {this.showsPreview && (
            <Preview content={this.state.content} onMouseDown={this.handlePreviewMouseDown} onClick={this.handlePreviewClick}/>
          )}
        </div>
      </div>
    );
  }
}

interface HeaderButtonProps {
  icon: string;
  label: string;
  shortcutKey: string;
  onClick: () => void;
}

// ヘッダーのボタン。マウスを乗せると、名前とショートカットを案内する
function HeaderButton({icon, label, shortcutKey, onClick}: HeaderButtonProps) {
  return (
    <span className={`fa ${icon} header-button dragholl`} onClick={onClick}>
      <span className="button-hint">
        {label}
        <span className="shortcut">{markit.isMac ? '⌘' : 'Ctrl+'}{shortcutKey}</span>
      </span>
    </span>
  );
}

// 最初に描くときから付箋の色にする
applyColor(new URLSearchParams(location.search).get('color') ?? DEFAULT_POST_COLOR);
createRoot(document.getElementById('container')!).render(<Post />);
