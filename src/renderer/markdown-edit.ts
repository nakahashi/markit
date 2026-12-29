// Markdown の入力欄とチェックリストの書き換え。内容の文字列だけを扱い、画面には触れない

// チェックリストの行頭（リストの記号とチェックボックス）。[ ] / [x] の中の 1 文字を書き換える
const TASK_MARKER = /^(?:[-*+]|\d+[.)])[ \t]+\[([ xX])\]/;

// content の offset から始まるリスト項目のチェックを付け外しした内容を返す。チェックリストでなければ null
export function toggleTask(content: string, offset: number): string | null {
  const match = TASK_MARKER.exec(content.slice(offset));
  if (!match) {
    return null;
  }
  const at = offset + match[0].length - 2;
  return content.slice(0, at) + (match[1] === ' ' ? 'x' : ' ') + content.slice(at + 1);
}

// 画像を入れる Markdown。複数あれば空行で区切る
export function imageMarkdown(paths: string[]): string {
  return paths.map((path) => `![](${path})`).join('\n\n');
}

// content の最後に、前の内容と空行で区切って text を足した内容を返す
export function appendBlock(content: string, text: string): string {
  if (content === '' || content.endsWith('\n\n')) {
    return content + text;
  }
  return content + (content.endsWith('\n') ? '\n' : '\n\n') + text;
}

// リスト項目の行頭（字下げ、リストの記号と後ろの空白、あればチェックボックス）
const LIST_ITEM = /^([ \t]*)(?:([-*+])|(\d+)([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;

// コードブロックの開き・閉じの行（字下げ、``` や ~~~ などの記号、言語名などの残り）
const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

// content の from から to までを text に置き換える書き換え。cursor があれば、書き換えた後にカーソルを from + cursor に置く
interface TextEdit {
  from: number;
  to: number;
  text: string;
  cursor?: number;
}

// コードブロックの範囲（開きの行の始まりから閉じの行の終わりまで。閉じがなければ内容の最後まで）
interface CodeBlock {
  start: number;
  end: number;
  // 閉じるのに使う行（開きと同じ字下げと記号）
  closing: string;
  closed: boolean;
}

// content の中のコードブロックを、CommonMark の決まりで探す
function codeBlocks(content: string): CodeBlock[] {
  const blocks: CodeBlock[] = [];
  let open: {start: number; indent: string; marker: string} | null = null;
  for (let start = 0; start <= content.length;) {
    const lineEnd = content.indexOf('\n', start);
    const end = lineEnd === -1 ? content.length : lineEnd;
    const match = FENCE.exec(content.slice(start, end));
    if (match) {
      const [, indent, marker, rest] = match;
      if (open === null) {
        // ``` の後ろの言語名などには ` を書けない（書いたものはコードブロックではない）
        if (!(marker.startsWith('`') && rest.includes('`'))) {
          open = {start, indent, marker};
        }
      } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && rest.trim() === '') {
        blocks.push({start: open.start, end, closing: open.indent + open.marker, closed: true});
        open = null;
      }
    }
    start = end + 1;
  }
  if (open !== null) {
    blocks.push({start: open.start, end: content.length, closing: open.indent + open.marker, closed: false});
  }
  return blocks;
}

// content の cursor の位置で Enter を押したときの書き換えを返す。普通に改行するときは null
export function editOnEnter(content: string, cursor: number): TextEdit | null {
  const lineStart = content.lastIndexOf('\n', cursor - 1) + 1;
  const lineEnd = content.indexOf('\n', cursor);
  const end = lineEnd === -1 ? content.length : lineEnd;
  const block = codeBlocks(content).find((b) => b.start <= lineStart && lineStart <= b.end);
  if (block) {
    // 閉じていないコードブロックの開きの行末で押したら、閉じの行を足して中の行にカーソルを置く
    if (block.start === lineStart && !block.closed && cursor === end) {
      return {from: cursor, to: cursor, text: `\n\n${block.closing}`, cursor: 1};
    }
    // コードブロックの中では、リストを続けない
    return null;
  }
  return continueList(content.slice(lineStart, end), lineStart, cursor);
}

// lineStart から始まる行 line の cursor の位置で Enter を押したときに、リストを続ける書き換えを返す。
// リストの項目の中でなければ null
function continueList(line: string, lineStart: number, cursor: number): TextEdit | null {
  const match = LIST_ITEM.exec(line);
  // 行頭の記号より前で押したときは、普通に改行する
  if (!match || cursor - lineStart < match[0].length) {
    return null;
  }
  const [prefix, indent, bullet, number, delimiter, space, task] = match;
  // 中身のない項目で押したら、記号を消してリストを終える
  if (line.slice(prefix.length).trim() === '') {
    return {from: lineStart, to: lineStart + line.length, text: ''};
  }
  // 番号付きリストは次の番号にし、チェックリストはチェックを付けずに続ける
  const marker = bullet ?? `${Number(number) + 1}${delimiter}`;
  return {from: cursor, to: cursor, text: `\n${indent}${marker}${space}${task ? '[ ] ' : ''}`};
}
