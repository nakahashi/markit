import React, {memo, useEffect, useState, type MouseEventHandler, type ReactNode} from 'react';
import Markdown, {type Components} from 'react-markdown';
import {REHYPE_PLUGINS, REMARK_PLUGINS} from './markdown-plugins';

// この文字数までは、どんな書き方でも固まるほど重くならないので、確かめずに描く
const UNCHECKED_LENGTH = 10_000;
// 変換にこれより長くかかる内容は、プレビューせずプレーンテキストで表示する（ミリ秒）
const CHECK_TIMEOUT_MS = 5000;

// チェックボックスを押せるようにし、リスト項目には元の Markdown のどこから始まるかを持たせる
const MARKDOWN_COMPONENTS: Components = {
  li: ({node, ...props}) => <li {...props} data-offset={node?.position?.start.offset}/>,
  // GFM で出る input はチェックリストのチェックボックスだけ。disabled を外して押せるようにする
  input: ({node: _node, disabled: _disabled, ...props}) => <input {...props} readOnly/>,
};

// content を変換しきれるかを、画面が固まらないよう Worker で確かめる。戻り値を呼ぶと途中でやめる
function checkContent(content: string, onResult: (ok: boolean) => void): () => void {
  const worker = new Worker(new URL('./preview-worker.ts', import.meta.url), {type: 'module'});
  const stop = () => {
    clearTimeout(timer);
    worker.terminate();
  };
  const finish = (ok: boolean) => {
    stop();
    onResult(ok);
  };
  const timer = setTimeout(() => finish(false), CHECK_TIMEOUT_MS);
  worker.addEventListener('message', (event: MessageEvent<boolean>) => finish(event.data));
  worker.addEventListener('error', () => finish(false));
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker の postMessage に送り先の指定はない
  worker.postMessage(content);
  return stop;
}

function PlainText({content}: {content: string}) {
  return <div className="plain-text">{content}</div>;
}

// 描画で例外が起きたら（引用の入れ子が深すぎるときなど）、代わりに content をプレーンテキストで表示する
class ErrorBoundary extends React.Component<{content: string; children: ReactNode}, {failed: boolean}> {
  state = {failed: false};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  render() {
    return this.state.failed ? <PlainText content={this.props.content}/> : this.props.children;
  }
}

// 内容が同じあいだは変換し直さない
const MarkdownView = memo(function MarkdownView({content}: {content: string}) {
  return (
    <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={MARKDOWN_COMPONENTS}>{content}</Markdown>
  );
});

interface PreviewProps {
  content: string;
  onMouseDown: MouseEventHandler<HTMLDivElement>;
  onClick: MouseEventHandler<HTMLDivElement>;
}

// Markdown のプレビュー。変換が重すぎる内容や変換できない内容は、プレーンテキストで表示する
export function Preview({content, onMouseDown, onClick}: PreviewProps) {
  // 最後に確かめた内容と、その結果
  const [checked, setChecked] = useState<{content: string; ok: boolean} | null>(null);
  const needsCheck = content.length > UNCHECKED_LENGTH;
  const checking = needsCheck && checked?.content !== content;

  useEffect(() => {
    if (!checking) {
      return undefined;
    }
    return checkContent(content, (ok) => setChecked({content, ok}));
  }, [checking, content]);

  // 確かめているあいだは、ちらつかないよう前のプレビューを残す。なければプレーンテキストを表示する
  const markdown = needsCheck ? (checked?.ok ? checked.content : null) : content;

  return (
    <div className="preview" aria-busy={checking} onMouseDown={onMouseDown} onClick={onClick}>
      {markdown === null ? <PlainText content={content}/> : (
        <ErrorBoundary key={markdown} content={markdown}>
          <MarkdownView content={markdown}/>
        </ErrorBoundary>
      )}
    </div>
  );
}
