import React, {type ChangeEvent, type FocusEvent} from 'react';
import {createRoot} from 'react-dom/client';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import './style.scss';

// preload で公開されたAPI（ファイル操作やウィンドウ操作はメインプロセスが行う）
const markit = window.markit;

interface PostProps {}

// Markdown のファイル名か（ヘッダーのファイル名の前に Markdown マークを出す）
function isMarkdown(fileName: string): boolean {
  return /\.(md|markdown)$/i.test(fileName);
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

interface PostViewState {
  content: string;
  autoResize: boolean;
  fileName: string | null;
}

const TEXTAREA_STYLE = {
  hidden: { overflow: 'hidden' },
  auto: { overflow: 'auto' },
} as const;

class Post extends React.Component<PostProps, PostViewState> {
  private height = 0;

  state: PostViewState = {
    content: '',
    autoResize: false,
    fileName: null,
  };

  createStateByDiff(diff: Partial<PostViewState>): PostViewState {
    return Object.assign({}, this.state, diff);
  }

  componentDidMount() {
    void this.setup();
  }

  // 初期内容を読み込んでから表示する（読み込み前に表示するとちらつくため）
  async setup() {
    const {content, autoResize, fileName} = await markit.init();
    this.setState(content ? { content, autoResize, fileName } : { autoResize, fileName });
    markit.onContentChanged(this.handleFileUpdate);

    window.addEventListener('resize', this.handleResize);
    this.height = window.innerHeight;
    markit.show();
  }

  componentDidUpdate(_prevProps: PostProps, prevState: PostViewState) {
    if (prevState.autoResize !== this.state.autoResize) {
      markit.setAutoResize(this.state.autoResize);
    }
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
            {fileName && isMarkdown(fileName) && <MarkdownIcon/>}
            <span className="file-name" title={fileName ?? undefined}>
              {fileName}
            </span>
          </span>
          <span className="fa fa-remove remove-icon header-button dragholl"
            onClick={this.handleRemove}
          />
        </div>
        <div className="body fix-height">
          <textarea id="editor" className="fix-width fix-height"
            style={textareaStyle}
            value={this.state.content}
            onChange={this.handleChange}
            onBlur={this.handleBlur}
          />
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById('container')!).render(<Post />);
