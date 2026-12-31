// Windows のタスクバーのアイコンの右クリックメニュー（ジャンプリスト）から選んだ操作。
// 項目を選ぶと markit.exe が `--markit-task=<操作>` の引数付きで起動される

export type Task = 'new-post' | 'settings' | 'quit';

const PREFIX = '--markit-task=';

// ジャンプリストに並べる項目
export const TASKS: ReadonlyArray<{task: Task; title: string; description: string}> = [
  {task: 'new-post', title: '新しい付箋', description: '新しい付箋を作ります'},
  {task: 'settings', title: '設定', description: '設定を開きます'},
  {task: 'quit', title: '終了', description: 'markit を終了します'}
];

export function taskArgument(task: Task): string {
  return `${PREFIX}${task}`;
}

// 起動時の引数から操作を取り出す。決めた項目以外（なし・知らない値）は null
export function parseTask(argv: readonly string[]): Task | null {
  const value = argv.find((arg) => arg.startsWith(PREFIX))?.slice(PREFIX.length);
  return TASKS.find(({task}) => task === value)?.task ?? null;
}
