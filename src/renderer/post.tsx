import React, {type ChangeEvent, type FocusEvent, type MouseEvent} from 'react';
import {createRoot} from 'react-dom/client';
import Markdown, {type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import './style.scss';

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

interface PostViewState {
  content: string;
  autoResize: boolean;
  fileName: string | null;
  // Markdown のファイルか。ヘッダーのファイル名の前に Markdown マークを出し、編集していないあいだはプレビューで表示する
  markdown: boolean;
  // 入力欄で編集しているか。Markdown のファイルでは、編集していないあいだプレビューを表示する
  editing: boolean;
}

const REMARK_PLUGINS = [remarkGfm];

// ウィンドウにフォーカスが来てから、この時間内に押したクリックはフォーカスのためのクリックとみなす（ミリ秒）
const ACTIVATION_CLICK_MS = 100;

// チェックリストの行頭（リストの記号とチェックボックス）。[ ] / [x] の中の 1 文字を書き換える
const TASK_MARKER = /^(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\]/;

// content の offset から始まるリスト項目のチェックを付け外しした内容を返す。チェックリストでなければ null
function toggleTask(content: string, offset: number): string | null {
  const match = TASK_MARKER.exec(content.slice(offset));
  if (!match) {
    return null;
  }
  const at = offset + match[0].length - 2;
  return content.slice(0, at) + (match[1] === ' ' ? 'x' : ' ') + content.slice(at + 1);
}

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
  private height = 0;
  // ウィンドウにフォーカスが来た時刻（event.timeStamp）
  #focusedAt = -Infinity;
  // プレビューで押したクリックが、ウィンドウにフォーカスを移すためのものか
  #activationClick = false;

  state: PostViewState = {
    content: '',
    autoResize: false,
    fileName: null,
    markdown: false,
    editing: false,
  };

  createStateByDiff(diff: Partial<PostViewState>): PostViewState {
    return Object.assign({}, this.state, diff);
  }

  componentDidMount() {
    void this.setup();
  }

  // 初期内容を読み込んでから表示する（読み込み前に表示するとちらつくため）
  async setup() {
    const {content, autoResize, fileName, markdown} = await markit.init();
    this.setState({ content, autoResize, fileName, markdown });
    markit.onContentChanged(this.handleFileUpdate);

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('focus', (event) => {
      this.#focusedAt = event.timeStamp;
    });
    this.height = window.innerHeight;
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
    this.setState(this.createStateByDiff({ content }));
  }

  handleResize = () => {
    // scrollHeight: 入力内容全体
    // offsetHeight: 要素の大きさ
    const textarea = document.getElementById('editor');
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return;
    }
    const areaCotentDiff = textarea.scrollHeight - textarea.offsetHeight;
    const resizeDiff = window.innerHeight - this.height;
    let newState = this.state;
    if (resizeDiff < 0) {
      if (areaCotentDiff > 0) {
        newState = this.createStateByDiff({ autoResize: false });
      }
    } else if (resizeDiff > 0) {
      if (areaCotentDiff <= 0) {
        newState = this.createStateByDiff({ autoResize: true });
      }
    }
    this.setState(newState);

    this.height = window.innerHeight;
  }

  handleBlur = (event: FocusEvent<HTMLTextAreaElement>) => {
    markit.save(event.target.value);
    this.setState(this.createStateByDiff({ editing: false }));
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
    this.setState(this.createStateByDiff({ editing: true }));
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
    this.setState(this.createStateByDiff({ content }));
    markit.save(content);
  }

  handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const textarea = event.target;

    if (this.state.autoResize) {
      const areaCotentDiff = textarea.scrollHeight - textarea.offsetHeight;
      if (areaCotentDiff > 0) {
        markit.growHeight(areaCotentDiff);
      }
    }

    this.setState(this.createStateByDiff({ content: textarea.value }));
    // 保存はフォーカスを外したときだが、外さずに終了しても失わないようメインプロセスに渡しておく
    markit.saveDraft(textarea.value);
  }

  handlePlus = () => {
    markit.addPost();
  }

  handleRemove = () => {
    markit.removePost();
  }

  render() {
    const textareaStyle = this.state.autoResize ? TEXTAREA_STYLE.hidden : TEXTAREA_STYLE.auto;
    const {fileName} = this.state;

    return (
      <div className="post fix-height">
        <div className="header fix-width">
          <span className="fa fa-plus header-button dragholl"
            onClick={this.handlePlus}
          />
          <span className="file-label">
            {/* markit 付箋はファイル名と同じく Markdown マークも出さない */}
            {fileName !== null && this.state.markdown && <MarkdownIcon/>}
            <span className="file-name" title={fileName ?? undefined}>
              {fileName}
            </span>
          </span>
          <span className="fa fa-remove remove-icon header-button dragholl"
            onClick={this.handleRemove}
          />
        </div>
        <div className="body fix-height">
          {/* 高さの自動調整は入力欄の大きさで判断するので、プレビュー中も入力欄は隠すだけで残しておく */}
          <textarea id="editor" className={`fix-width fix-height${this.showsPreview ? ' hidden-editor' : ''}`}
            style={textareaStyle}
            value={this.state.content}
            onChange={this.handleChange}
            onBlur={this.handleBlur}
          />
          {this.showsPreview && (
            <div className="preview" onMouseDown={this.handlePreviewMouseDown} onClick={this.handlePreviewClick}>
              <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>{this.state.content}</Markdown>
            </div>
          )}
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('container')!).render(<Post />);
