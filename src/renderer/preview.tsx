import React, {memo, useCallback, useEffect, useState, type MouseEvent, type MouseEventHandler, type ReactNode} from 'react';
import Markdown, {defaultUrlTransform, type Components} from 'react-markdown';
import {POST_IMAGE_SCHEME} from '../shared/types';
import {REHYPE_PLUGINS, REMARK_PLUGINS} from './markdown-plugins';

// この文字数までは、どんな書き方でも固まるほど重くならないので、確かめずに描く
const UNCHECKED_LENGTH = 10_000;
// 変換にこれより長くかかる内容は、プレビューせずプレーンテキストで表示する（ミリ秒）
const CHECK_TIMEOUT_MS = 5000;

// 行き先の案内に出す、URL のホストより後ろの文字数
const MAX_URL_PATH_LENGTH = 100;

// C:\ などで始まる Windows の絶対パス。\ は変換の途中で %5C になる
const WINDOWS_PATH = /^[a-z]:(?:[\\/]|%5C)/i;

// react-markdown は知らないスキームの URL を消すので、画像の C: をスキームと間違えて消さないようにする
const urlTransform = (url: string, key: string) => key === 'src' && WINDOWS_PATH.test(url) ? url : defaultUrlTransform(url);

// 付箋フォルダの画像は、メインプロセスが中身を返す専用の URL で読み込む。
// http: などの URL はそのままにする（CSP で止まるので読み込まない）
function imageUrl(src: string | undefined): string | undefined {
  return !src || (/^[a-z][a-z\d+.-]*:/i.test(src) && !WINDOWS_PATH.test(src)) ? src : `${POST_IMAGE_SCHEME}://image/?src=${encodeURIComponent(src)}`;
}

// チェックボックスを押せるようにし、リスト項目には元の Markdown のどこから始まるかを持たせる
const MARKDOWN_COMPONENTS: Components = {
  li: ({node, ...props}) => <li {...props} data-offset={node?.position?.start.offset}/>,
  // GFM で出る input はチェックリストのチェックボックスだけ。disabled を外して押せるようにする
  input: ({node: _node, disabled: _disabled, ...props}) => <input {...props} readOnly/>,
  // リンクのタイトルは、偽の行き先を書けるので出さない。本当の行き先は linkLabel で作って出す
  a: ({node: _node, title: _title, ...props}) => <a {...props}/>,
  img: ({node: _node, src, ...props}) => <img {...props} src={imageUrl(src)}/>,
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
    <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={MARKDOWN_COMPONENTS} urlTransform={urlTransform}>{content}</Markdown>
  );
});

// マウスを乗せているリンクの行き先と、案内を付箋の上に出すか
interface HoveredLink {
  url: string;
  atTop: boolean;
}

// リンクの行き先の案内に出す文字。ブラウザで開かないリンクは null。
// ホスト名は、別のサイトに見せかけられないよう省略しない。ユーザー名とパスワードは、ホスト名と紛らわしいので出さない
function linkLabel(href: string): string | null {
  if (!URL.canParse(href)) {
    return null;
  }
  const {protocol, origin, pathname, search, hash} = new URL(href);
  if (protocol !== 'http:' && protocol !== 'https:') {
    return null;
  }
  const rest = pathname + search + hash;
  return origin + (rest.length > MAX_URL_PATH_LENGTH ? `${rest.slice(0, MAX_URL_PATH_LENGTH)}…` : rest);
}

// マウスの下にあるリンクを調べる。案内がリンクに重ならないよう、下半分のリンクでは上に出す
function findHoveredLink({target, currentTarget, clientY}: MouseEvent<HTMLDivElement>): HoveredLink | null {
  const link = target instanceof Element ? target.closest('a') : null;
  const url = link?.getAttribute('href') ? linkLabel(link.href) : null;
  if (url === null) {
    return null;
  }
  const {top, height} = currentTarget.getBoundingClientRect();
  return {url, atTop: clientY > top + height / 2};
}

interface PreviewProps {
  content: string;
  onMouseDown: MouseEventHandler<HTMLDivElement>;
  onClick: MouseEventHandler<HTMLDivElement>;
}

// Markdown のプレビュー。変換が重すぎる内容や変換できない内容は、プレーンテキストで表示する
export function Preview({content, onMouseDown, onClick}: PreviewProps) {
  // 最後に確かめた内容と、その結果
  const [checked, setChecked] = useState<{content: string; ok: boolean} | null>(null);
  const [hoveredLink, setHoveredLink] = useState<HoveredLink | null>(null);
  const handleMouseOver = useCallback((event: MouseEvent<HTMLDivElement>) => setHoveredLink(findHoveredLink(event)), []);
  const handleMouseLeave = useCallback(() => setHoveredLink(null), []);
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
    <>
      <div className="preview" aria-busy={checking} onMouseDown={onMouseDown} onClick={onClick}
        onMouseOver={handleMouseOver} onMouseLeave={handleMouseLeave}>
        {markdown === null ? <PlainText content={content}/> : (
          <ErrorBoundary key={markdown} content={markdown}>
            <MarkdownView content={markdown}/>
          </ErrorBoundary>
        )}
      </div>
      {hoveredLink && <div className={`link-hint${hoveredLink.atTop ? ' at-top' : ''}`}>{hoveredLink.url}</div>}
    </>
  );
}
