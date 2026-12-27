import Markdown from 'react-markdown';
import {REHYPE_PLUGINS, REMARK_PLUGINS} from './markdown-plugins';

// 受け取った Markdown を画面と同じように変換してみて、最後までできたかを返す。
// 時間がかかりすぎるときは、呼び出し側（preview.tsx）がこの Worker ごと止める
self.addEventListener('message', (event: MessageEvent<string>) => {
  let ok = true;
  try {
    Markdown({children: event.data, remarkPlugins: REMARK_PLUGINS, rehypePlugins: REHYPE_PLUGINS});
  } catch {
    ok = false;
  }
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker の postMessage に送り先の指定はない
  self.postMessage(ok);
});
