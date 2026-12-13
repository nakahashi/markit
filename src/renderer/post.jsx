import {Container, Row, Col} from 'react-bootstrap';
import React from 'react';
import {createRoot} from 'react-dom/client';
import '../../vendor/bootstrap/css/bootstrap.min.css';
import '../../vendor/font-awesome/css/font-awesome.min.css';
import './style.scss';

// preload.js で公開されたAPI（ファイル操作やウィンドウ操作はメインプロセスが行う）
const markit = window.markit;

class Post extends React.Component {
  constructor(props) {
    super(props);

    this.height = 0;
    this.state = {
      content: '',
      autoResize: false,
    };
  }

  createStateByDiff(diff) {
    return Object.assign({}, this.state, diff);
  }

  async componentDidMount() {
    const {content, autoResize} = await markit.init();
    this.setState(content ? { content, autoResize } : { autoResize });
    markit.onContentChanged(this.handleFileUpdate);

    window.addEventListener('resize', this.handleResize);
    this.height = window.innerHeight;
    markit.show();
  }

  componentDidUpdate(_prevProps, prevState) {
    if (prevState.autoResize !== this.state.autoResize) {
      markit.setAutoResize(this.state.autoResize);
    }
  }

  handleFileUpdate = (content) => {
    if (content) {
      this.setState(this.createStateByDiff({ content }));
    }
  }

  handleResize = (event) => {
    // scrollHeight: 入力内容全体
    // offsetHeight: 要素の大きさ
    const textarea = document.getElementById('editor');
    const areaCotentDiff = textarea.scrollHeight - textarea.offsetHeight;
    const resizeDiff = window.innerHeight - this.height;
    var newState = this.state;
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

  handleBlur = (event) => {
    markit.save(event.target.value);
  }

  handleChange = (event) => {
    const textarea = event.target;

    if (this.state.autoResize) {
      const areaCotentDiff = textarea.scrollHeight - textarea.offsetHeight;
      if (areaCotentDiff > 0) {
        markit.growHeight(areaCotentDiff);
      }
    }

    this.setState(this.createStateByDiff({ content: textarea.value }));
  }

  handlePlus = (event) => {
    markit.addPost();
  }

  handleRemove = (event) => {
    markit.removePost();
  }

  render() {
    const overflow = this.state.autoResize ? 'hidden' : 'auto';
    const textareaStyle = { overflow };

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

createRoot(document.getElementById('container')).render(<Post />);
