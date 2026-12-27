import React, {type ChangeEvent, type FocusEvent, type KeyboardEvent, type MouseEvent} from 'react';
import {createRoot} from 'react-dom/client';
import Markdown, {type Components} from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import 'highlight.js/styles/github.css';
import './style.scss';
import {editOnEnter, toggleTask} from './markdown-edit';

// preload で公開されたAPI（ファイル操作やウィンドウ操作はメインプロセスが行う）
const markit = window.markit;

interface PostProps {}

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
}

const REMARK_PLUGINS = [remarkGfm];
// 言語名を書いたコードブロックに色を付ける（言語名のないものは推測しない）。よく使う言語だけを入れている
const REHYPE_PLUGINS = [rehypeHighlight];

// ウィンドウにフォーカスが来てから、この時間内に押したクリックはフォーカスのためのクリックとみなす（ミリ秒）
const ACTIVATION_CLICK_MS = 100;

// チェックボックスを押せるようにし、リスト項目には元の Markdown のどこから始まるかを持たせる
const MARKDOWN_COMPONENTS: Components = {
  li: ({node, ...props}) => <li {...props} data-offset={node?.position?.start.offset}/>,
  // GFM で出る input はチェックリストのチェックボックスだけ。disabled を外して押せるようにする
  input: ({node: _node, disabled: _disabled, ...props}) => <input {...props} readOnly/>,
};

const TEXTAREA_STYLE = {
  hidden: { overflow: 'hidden' },
  auto: { overflow: 'auto' },
} as const;

class Post extends React.Component<PostProps, PostViewState> {
  #height = 0;
  // ウィンドウにフォーカスが来た時刻（event.timeStamp）
  #focusedAt = -Infinity;
  // プレビューで押したクリックが、ウィンドウにフォーカスを移すためのものか
  #activationClick = false;

  state: PostViewState = {
    content: '',
    autoResize: false,
    fileName: null,
    markdown: false,
    text: false,
    editing: false,
  };

  componentDidMount() {
    void this.setup();
  }

  // 初期内容を読み込んでから表示する（読み込み前に表示するとちらつくため）
  async setup() {
    const {content, autoResize, fileName, markdown, text} = await markit.init();
    this.setState({ content, autoResize, fileName, markdown, text });
    markit.onContentChanged(this.handleFileUpdate);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('focus', (event) => {
      this.#focusedAt = event.timeStamp;
    });
    this.#height = window.innerHeight;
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

  handleFileUpdate = (content: string) => {
    // 空文字も「外で中身を全部消した」変更なので、そのまま表示に反映する。
    // 以前はここで空文字を捨てていたため、表示に前の内容が残り、フォーカスを外すとそれで上書きしていた。
    // ファイルを読めなかったときはメインプロセスが送ってこないので、ここで空文字を特別扱いする必要はない
    this.setState({ content });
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

  // フォーカスのないウィンドウをクリックしたときは、フォーカスが移るだけにする。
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
    // フォーカスを移すためのクリックでは、編集にもチェックの付け外しにもしない
    if (this.#activationClick) {
      event.preventDefault();
      return;
    }
    // チェックボックスは編集に戻らず、ファイルの [ ] / [x] を書き換えて保存する
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      // 表示は書き換えた内容から描き直すので、ここでは切り替えない
      event.preventDefault();
      this.toggleTask(target);
      return;
    }
    // 文字を選んでコピーしようとしているときも、編集には戻らない
    if (window.getSelection()?.toString()) {
      return;
    }
    this.setState({ editing: true });
  }

  toggleTask(checkbox: HTMLInputElement) {
    const offset = Number(checkbox.closest('li')?.dataset.offset);
    if (!Number.isInteger(offset)) {
      return;
    }
    const content = toggleTask(this.state.content, offset);
    if (content === null) {
      return;
    }
    this.setState({ content });
    markit.save(content);
  }

  handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const textarea = event.target;

    if (this.state.autoResize) {
      const areaContentDiff = textarea.scrollHeight - textarea.offsetHeight;
      if (areaContentDiff > 0) {
        markit.growHeight(areaContentDiff);
      }
    }

    this.setState({ content: textarea.value });
    // 保存はフォーカスを外したときだが、外さずに終了しても失わないようメインプロセスに渡しておく
    markit.saveDraft(textarea.value);
  }

  // Markdown の付箋では、リストの項目で Enter を押すと次の行も同じ記号で始め、コードブロックの開きで押すと閉じを足す
  handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // 日本語入力の確定の Enter や Shift+Enter などは、普通の改行にする
    if (!this.state.markdown || event.key !== 'Enter' || event.nativeEvent.isComposing
      || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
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
  }

  handlePlus = () => {
    markit.addPost();
  }

  handleArchive = () => {
    markit.archivePost();
  }

  handleTrash = () => {
    markit.trashPost();
  }

  render() {
    const textareaStyle = this.state.autoResize ? TEXTAREA_STYLE.hidden : TEXTAREA_STYLE.auto;
    const {fileName} = this.state;

    return (
      <div className="post fix-height">
        <div className="header fix-width">
          <HeaderButton icon="fa-plus" label="新しい付箋" shortcut="⌘N" onClick={this.handlePlus}/>
          <span className="file-label">
            {/* markit 付箋はファイル名を出さず、マークだけを出す */}
            {this.state.markdown && <MarkdownIcon/>}
            {this.state.text && <TextIcon/>}
            <span className="file-name" title={fileName ?? undefined}>
              {fileName}
            </span>
          </span>
          <HeaderButton icon="fa-archive" label="アーカイブ" shortcut="⌘↩" onClick={this.handleArchive}/>
          <HeaderButton icon="fa-trash-o" label="ゴミ箱に移す" shortcut="⌘W" onClick={this.handleTrash}/>
        </div>
        <div className="body fix-height">
          {/* 高さの自動調整は入力欄の大きさで判断するので、プレビュー中も入力欄は隠すだけで残しておく */}
          <textarea id="editor" className={`fix-width fix-height${this.showsPreview ? ' hidden-editor' : ''}`}
            style={textareaStyle}
            value={this.state.content}
            onChange={this.handleChange}
            onKeyDown={this.handleKeyDown}
            onFocus={this.handleFocus}
            onBlur={this.handleBlur}
          />
          {this.showsPreview && (
            <div className="preview" onMouseDown={this.handlePreviewMouseDown} onClick={this.handlePreviewClick}>
              <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={MARKDOWN_COMPONENTS}>{this.state.content}</Markdown>
            </div>
          )}
        </div>
      </div>
    );
  }
}

interface HeaderButtonProps {
  icon: string;
  label: string;
  shortcut: string;
  onClick: () => void;
}

// ヘッダーのボタン。マウスを乗せると、名前とショートカット（macOS だけ）を案内する
function HeaderButton({icon, label, shortcut, onClick}: HeaderButtonProps) {
  return (
    <span className={`fa ${icon} header-button dragholl`} onClick={onClick}>
      <span className="button-hint">
        {label}
        {markit.isMac && <span className="shortcut">{shortcut}</span>}
      </span>
    </span>
  );
}

createRoot(document.getElementById('container')!).render(<Post />);
