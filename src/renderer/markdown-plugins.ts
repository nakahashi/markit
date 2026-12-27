import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

// プレビューの描画と、その重さの確認（preview-worker.ts）で同じものを使う
export const REMARK_PLUGINS = [remarkGfm];
// 言語名を書いたコードブロックに色を付ける（言語名のないものは推測しない）。よく使う言語だけを入れている
export const REHYPE_PLUGINS = [rehypeHighlight];
