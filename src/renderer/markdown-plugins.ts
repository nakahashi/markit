import rehypeHighlight from 'rehype-highlight';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

// プレビューの描画と、その重さの確認（preview-worker.ts）で同じものを使う
// 付箋には短いメモを書くことが多いので、CommonMark と違い、段落の中の 1 つだけの改行も改行（<br>）にする
export const REMARK_PLUGINS = [remarkGfm, remarkBreaks];
// 言語名を書いたコードブロックに色を付ける（言語名のないものは推測しない）。よく使う言語だけを入れている
export const REHYPE_PLUGINS = [rehypeHighlight];
