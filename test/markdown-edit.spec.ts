import {test, expect} from '@playwright/test';
import {appendBlock, editOnEnter, toggleTask} from '../src/renderer/markdown-edit';

// アプリを起動せずに、E2E（app.spec.ts）で確かめていない細かい条件だけを見る

// 内容の末尾で Enter を押したときの書き換え
const enterAtEnd = (content: string) => editOnEnter(content, content.length);

test('行頭の記号より前で Enter を押すと、リストを続けないこと', () => {
  expect(editOnEnter('- a', 0)).toBeNull();
  expect(editOnEnter('- a', 1)).toBeNull();
  // 記号のすぐ後ろからは続ける
  expect(editOnEnter('- a', 2)).toEqual({from: 2, to: 2, text: '\n- '});
});

test('1) の形の番号付きリストも、同じ形で続けること', () => {
  expect(enterAtEnd('9) a')).toEqual({from: 4, to: 4, text: '\n10) '});
});

test('開きより短い記号や違う種類の記号では、コードブロックを閉じないこと', () => {
  // コードブロックの中のままなので、リストを続けない
  expect(enterAtEnd('````\n```\n- a')).toBeNull();
  expect(enterAtEnd('```\n~~~\n- a')).toBeNull();
  // 開きより長い記号なら閉じるので、その後ろではリストを続ける
  expect(enterAtEnd('```\n````\n- a')).toMatchObject({text: '\n- '});
});

test('``` の後ろに ` がある行は、コードブロックの開きとみなさないこと', () => {
  expect(enterAtEnd('```a`b')).toBeNull();
  expect(enterAtEnd('```a`b\n- a')).toMatchObject({text: '\n- '});
  // ~~~ の後ろには ` を書ける
  expect(enterAtEnd('~~~a`b')).toMatchObject({text: '\n\n~~~'});
});

test('チェックリストではない位置では、チェックを付け外ししないこと', () => {
  expect(toggleTask('- a', 0)).toBeNull();
  expect(toggleTask('- [ ] a', 2)).toBeNull();
  expect(toggleTask('- [ ] a', 0)).toBe('- [x] a');
});

test('内容の最後に足すときは、空行をちょうど 1 行挟むこと', () => {
  expect(appendBlock('', 'x')).toBe('x');
  expect(appendBlock('a', 'x')).toBe('a\n\nx');
  expect(appendBlock('a\n', 'x')).toBe('a\n\nx');
  expect(appendBlock('a\n\n', 'x')).toBe('a\n\nx');
});
