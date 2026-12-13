import {Container, Row, Col} from 'react-bootstrap';
import React, {type ChangeEvent, type FocusEvent} from 'react';
import {createRoot} from 'react-dom/client';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import './style.scss';

// preload で公開されたAPI（ファイル操作やウィンドウ操作はメインプロセスが行う）
const markit = window.markit;

interface PostProps {}

interface PostViewState {
  content: string;
  autoResize: boolean;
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
  };

  createStateByDiff(diff: Partial<PostViewState>): PostViewState {
    return Object.assign({}, this.state, diff);
  }

  componentDidMount() {
    void this.setup();
  }

  // 初期内容を読み込んでから表示する（読み込み前に表示するとちらつくため）
  async setup() {
    const {content, autoResize} = await markit.init();
    this.setState(content ? { content, autoResize } : { autoResize });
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
    if (content) {
      this.setState(this.createStateByDiff({ content }));
    }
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
  }

  handlePlus = () => {
    markit.addPost();
  }

  handleRemove = () => {
    markit.removePost();
  }

  render() {
    const textareaStyle = this.state.autoResize ? TEXTAREA_STYLE.hidden : TEXTAREA_STYLE.auto;

    return (
      <div className="post fix-height">
        <Container><Row><div className="header fix-width">
          <Col xs={6}>
            <span className="fa fa-plus header-button dragholl"
              onClick={this.handlePlus}
            />
          </Col>
          <Col xs={6}><div className="remove-icon">
            <span className="fa fa-remove pull-right header-button dragholl"
              onClick={this.handleRemove}
            />
          </div></Col>
        </div></Row></Container>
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
