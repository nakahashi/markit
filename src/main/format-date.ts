const pad = (n: number) => String(n).padStart(2, '0');

// ファイル名に使えるよう、2026-12-26_103000 の形にする（ローカル時刻）
export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
