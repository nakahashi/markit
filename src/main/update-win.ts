import {execFile, spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import {promisify} from 'util';

// Windows でのアプリの入れ替え。アプリを起動せずにテストできるよう、Electron は使わない（updater.ts が使う）。
//
// 動いている markit のフォルダは入れ替えられないので、次のように進める。
// 1. markit のフォルダの隣に作業用のフォルダを作り、zip のダウンロード・展開・確認をする
// 2. 入れ替え用の PowerShell を起動してから、markit を終了する
// 3. PowerShell が markit の終了を待ち、フォルダごと入れ替えて起動する。失敗したら元に戻して起動する
// 4. 次に起動した markit が、残ったものを片付け、失敗していたら知らせる
//
// 作業用のフォルダの中身
//   markit.zip  ダウンロードした zip
//   new/        zip を展開したもの
//   old/        入れ替える前の markit のフォルダ
//   ready       入れ替え用の PowerShell が、markit の終了を待ち始めた印
//   go          入れ替えてよい印。markit が終了の直前に書く。なければ PowerShell は何もしない
//   error.txt   入れ替えに失敗した理由

const EXE_NAME = 'markit.exe';
const PRODUCT_NAME = 'markit';
// zip の中のフォルダの名前
const ZIP_FOLDER = 'markit-win32-x64';
// 配布版に入っているファイルの一覧（win/write-file-list.mjs が作る）
const FILE_LIST = 'resources/markit-files.txt';
const WORK_PREFIX = '.markit-update-';

// markit の終了と、使用中のファイルが空くのを待つ時間の上限
const WAIT_TIMEOUT = 60 * 1000;
// 入れ替え用の PowerShell が動き出すのを待つ時間の上限
const LAUNCH_TIMEOUT = 60 * 1000;

// 付属のコマンドは、同じ名前の別のものを動かさないよう、PATH から探さず絶対パスで呼ぶ
const SYSTEM_FOLDER = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const TAR = path.join(SYSTEM_FOLDER, 'tar.exe');
const POWERSHELL = path.join(SYSTEM_FOLDER, 'WindowsPowerShell\\v1.0\\powershell.exe');
const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-Command'];

// PowerShell のスクリプトは固定の文字列にし、パスは環境変数で渡す。パスの一部がコマンドとして実行されないようにするため。
// 引数として渡すので " は使わない。環境によって読み込めないことのあるコマンドレットも使わず、.NET の機能だけで書く

const VERSION_SCRIPT = `
$ErrorActionPreference = 'Stop'
$info = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:MARKIT_UPDATE_EXE)
[Console]::Out.Write($info.ProductName + ' ' + $info.ProductVersion)
`;

const DELETE_SCRIPT = `
$ErrorActionPreference = 'Stop'
if ([IO.Directory]::Exists($env:MARKIT_UPDATE_WORK)) { [IO.Directory]::Delete($env:MARKIT_UPDATE_WORK, $true) }
`;

// 入れ替え用の PowerShell を起動し、markit の終了を待ち始めるまで見届ける。
// Node が起動したプロセスは markit と一緒に終わらされるが、そこから起動したプロセスは残るので、間に 1 つ挟む
const LAUNCH_SCRIPT = `
$ErrorActionPreference = 'Stop'
$quote = [string][char]34
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = $env:MARKIT_UPDATE_POWERSHELL
$info.Arguments = '${POWERSHELL_ARGS.join(' ')} ' + $quote + $env:MARKIT_UPDATE_SCRIPT + $quote
$info.UseShellExecute = $false
$info.CreateNoWindow = $true
$ready = [IO.Path]::Combine($env:MARKIT_UPDATE_WORK, 'ready')
$replacer = [Diagnostics.Process]::Start($info)
while (-not [IO.File]::Exists($ready)) {
  if ($replacer.WaitForExit(100)) { exit 1 }
}
exit 0
`;

const REPLACE_SCRIPT = `
$ErrorActionPreference = 'Stop'
$work = $env:MARKIT_UPDATE_WORK
$folder = $env:MARKIT_UPDATE_FOLDER
$timeout = [int]$env:MARKIT_UPDATE_TIMEOUT
$old = [IO.Path]::Combine($work, 'old')
$next = [IO.Path]::Combine($work, 'new', '${ZIP_FOLDER}')
$go = [IO.Path]::Combine($work, 'go')

# 終了した後に番号が使い回されても取り違えないよう、先にハンドルを開いておく
$app = [Diagnostics.Process]::GetProcessById([int]$env:MARKIT_UPDATE_PID)
$null = $app.Handle

# この後に起動する markit に引き継がない
foreach ($name in 'WORK', 'FOLDER', 'TIMEOUT', 'PID', 'POWERSHELL', 'SCRIPT') {
  [Environment]::SetEnvironmentVariable('MARKIT_UPDATE_' + $name, $null)
}

function Save-Failure($message) {
  try { [IO.File]::WriteAllText([IO.Path]::Combine($work, 'error.txt'), $message) } catch { }
}

# 終了の直後やウイルス対策ソフトの検査中は、ファイルが使用中で失敗することがあるので、繰り返す
function Move-Folder($from, $to) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($timeout)
  while ($true) {
    # 取り消されたか、待っているあいだに利用者が markit を起動した
    if ($from -eq $folder -and -not [IO.File]::Exists($go)) { exit 0 }
    try {
      [IO.Directory]::Move($from, $to)
      return
    } catch {
      if ([DateTime]::UtcNow -ge $deadline) { throw }
    }
    [Threading.Thread]::Sleep(200)
  }
}

# 古いフォルダは後で消すので、markit 以外のファイルが入っていたら入れ替えない
function Assert-OnlyMarkit {
  $lines = [IO.File]::ReadAllLines([IO.Path]::Combine($old, '${FILE_LIST}'))
  $known = [Collections.Generic.HashSet[string]]::new([string[]]$lines, [StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in [IO.Directory]::GetFileSystemEntries($old, '*', [IO.SearchOption]::AllDirectories)) {
    if (-not $known.Contains($entry.Substring($old.Length + 1).Replace([char]92, [char]47))) {
      throw 'markit のフォルダに、ほかのファイルがあります。'
    }
  }
}

[IO.File]::WriteAllText([IO.Path]::Combine($work, 'ready'), '')

if (-not $app.WaitForExit($timeout)) {
  Save-Failure 'markit が終了しなかったため、入れ替えられませんでした。'
  exit 1
}

$failure = $null
try {
  Move-Folder $folder $old
  try {
    Assert-OnlyMarkit
    Move-Folder $next $folder
  } catch {
    $reason = $_
    Move-Folder $old $folder
    throw $reason
  }
} catch {
  $failure = $_.Exception.GetBaseException().Message
}

if ($failure) {
  Save-Failure $failure
} else {
  # 消せなければ、次に起動した markit が消す
  try { [IO.Directory]::Delete($work, $true) } catch { }
}

# 元の場所に戻すこともできなかったときは、退避した先から起動する
if (-not [IO.Directory]::Exists($folder)) { $folder = $old }
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = [IO.Path]::Combine($folder, '${EXE_NAME}')
$start.WorkingDirectory = $folder
$start.UseShellExecute = $false
$null = [Diagnostics.Process]::Start($start)
`;

// 更新の途中であることの記録。作業用のフォルダを、次に起動したときに片付けるために残す
interface UpdateRecord {
  work: string;
  folder: string;
  version: string;
}

export interface ZipUpdate {
  // zip を、渡したパスに保存する。中身の大きさとハッシュも確かめる
  download: (file: string) => Promise<void>;
  // 入れ替える markit のフォルダ
  folder: string;
  version: string;
  // 更新の記録を置くファイル
  recordFile: string;
  // 終了を待つ markit のプロセス
  pid: number;
  timeout?: number;
}

// 起動している markit のフォルダを、実行ファイルのパスから求める。リンクを通して起動していても、実際のフォルダを返す
export function folderOf(execPath: string): string {
  return fs.realpathSync(path.dirname(execPath));
}

// フォルダごと入れ替えてよいか。markit 以外のファイルがあるときや、書き込めないとき、一覧のない古い版のときは入れ替えない
export function canReplaceFolder(folder: string): boolean {
  const parent = path.dirname(folder);
  if (parent === folder) {
    return false;
  }
  try {
    const known = new Set(fs.readFileSync(path.join(folder, FILE_LIST), 'utf8').split(/\r?\n/).map((line) => line.toLowerCase()));
    if (!listEntries(folder).every((entry) => known.has(entry.toLowerCase()))) {
      return false;
    }
    // Windows の fs.access はアクセス権を見ないので、実際に作ってみる
    for (const place of [parent, folder]) {
      fs.rmdirSync(fs.mkdtempSync(path.join(place, WORK_PREFIX)));
    }
    return true;
  } catch {
    return false;
  }
}

// フォルダの中のすべてのファイルとフォルダを、/ 区切りの相対パスで返す。
// Electron の fs は app.asar をフォルダとして扱うことがあるので、recursive は使わず、種類を見ながらたどる。リンクの先には入らない
function listEntries(folder: string, prefix = ''): string[] {
  return fs.readdirSync(path.join(folder, prefix), {withFileTypes: true}).flatMap((entry) => {
    const relative = `${prefix}${entry.name}`;
    return entry.isDirectory() ? [relative, ...listEntries(folder, `${relative}/`)] : [relative];
  });
}

// 新しい版を用意し、markit が終了したら入れ替わるようにする。正常に終わったら、呼び出し側はすぐに markit を終了する。
// 失敗したときは何も入れ替えずに例外になる
export async function installZip({download, folder, version, recordFile, pid, timeout = WAIT_TIMEOUT}: ZipUpdate): Promise<void> {
  // 同じドライブの中なら、フォルダの名前の変更だけで入れ替えられるので、markit のフォルダの隣に用意する
  const work = await fs.promises.mkdtemp(path.join(path.dirname(folder), WORK_PREFIX));
  try {
    const record: UpdateRecord = {work, folder, version};
    await fs.promises.writeFile(recordFile, JSON.stringify(record));

    await download(path.join(work, 'markit.zip'));
    await extract(work);
    await verifyExe(path.join(work, 'new', ZIP_FOLDER, EXE_NAME), version);
    // ダウンロードのあいだに、ほかのファイルが置かれているかもしれない
    if (!canReplaceFolder(folder)) {
      throw new Error('markit のフォルダに書き込めないか、ほかのファイルがあります。');
    }
    await launchReplacer({work, folder, pid, timeout});
    await fs.promises.writeFile(path.join(work, 'go'), '');
  } catch (error) {
    await cleanUp(work, recordFile);
    throw error;
  }
}

// 前の更新で残ったものを片付ける。入れ替えに失敗していたら、その理由を返す
export async function finishUpdate(recordFile: string, currentVersion: string, execPath: string): Promise<string | null> {
  const record = await readRecord(recordFile);
  if (!record) {
    return null;
  }
  const {work, folder, version} = record;
  const failure = await fs.promises.readFile(path.join(work, 'error.txt'), 'utf8').catch(() => null);

  // 元の場所に戻せなかったときは、markit が作業用のフォルダの中にしかないので消さない
  if (!fs.existsSync(folder) || execPath.toLowerCase().startsWith(`${work}${path.sep}`.toLowerCase())) {
    if (failure === null) {
      // まだ入れ替えている途中かもしれない
      return null;
    }
    await fs.promises.rm(recordFile, {force: true});
    return `${failure}\n\nmarkit のフォルダを元の場所に戻せませんでした。今は次の場所にあります。\n${path.join(work, 'old')}`;
  }

  // 終了の前に取りやめた更新（ダウンロード中に markit を終了したときなど）は、知らせずに片付ける
  const go = path.join(work, 'go');
  const started = fs.existsSync(go);
  // 入れ替えを待っている PowerShell が残っていても、片付けている途中のものに入れ替えないよう、先に取り消す
  await fs.promises.rm(go, {force: true});
  await cleanUp(work, recordFile);
  if (!started || currentVersion === version) {
    return null;
  }
  return failure ?? '新しい版への入れ替えが、途中で止まりました。';
}

// 記録がないときや、読み取れないときは null。作業用のフォルダでないものを消さないよう、名前も確かめる
async function readRecord(recordFile: string): Promise<UpdateRecord | null> {
  try {
    const {work, folder, version} = JSON.parse(await fs.promises.readFile(recordFile, 'utf8')) as Partial<Record<keyof UpdateRecord, unknown>>;
    if (typeof work === 'string' && typeof folder === 'string' && typeof version === 'string' &&
        path.isAbsolute(work) && path.basename(work).startsWith(WORK_PREFIX)) {
      return {work, folder, version};
    }
  } catch {
    // 更新していなければ、記録はない
  }
  return null;
}

// 日本語などを含むパスを tar が読み違えることがあるので、作業フォルダを移して、相対パスだけを渡す
async function extract(work: string) {
  const dest = path.join(work, 'new');
  await fs.promises.mkdir(dest);
  await promisify(execFile)(TAR, ['-x', '-f', '..\\markit.zip'], {cwd: dest, windowsHide: true});
}

// 別のアプリや違う版に入れ替えないようにする。署名がないので、実行ファイルに書かれた製品名とバージョンを見る
async function verifyExe(exe: string, version: string) {
  const {stdout} = await promisify(execFile)(POWERSHELL, [...POWERSHELL_ARGS, VERSION_SCRIPT], powerShellOptions({EXE: exe}));
  if (stdout !== `${PRODUCT_NAME} ${version}`) {
    throw new Error('ダウンロードしたアプリが、更新する版と一致しません。');
  }
}

async function launchReplacer({work, folder, pid, timeout}: {work: string; folder: string; pid: number; timeout: number}) {
  const options = powerShellOptions({
    WORK: work,
    FOLDER: folder,
    PID: String(pid),
    TIMEOUT: String(timeout),
    POWERSHELL,
    SCRIPT: REPLACE_SCRIPT
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    // 出力を受け取ると、入れ替え用の PowerShell にも引き継がれて終わりを待ち続けるので、つながない
    const launcher = spawn(POWERSHELL, [...POWERSHELL_ARGS, LAUNCH_SCRIPT], {...options, stdio: 'ignore', timeout: LAUNCH_TIMEOUT});
    launcher.once('error', reject);
    launcher.once('exit', resolve);
  });
  if (code !== 0) {
    throw new Error('更新用のプログラムを起動できませんでした。');
  }
}

// 作業用のフォルダと記録を消す。消せなければ、次に起動したときに消せるよう記録を残す。
// Electron の fs は app.asar をフォルダとして扱い、中身を消せないので PowerShell を使う
async function cleanUp(work: string, recordFile: string) {
  try {
    if (fs.existsSync(work)) {
      await promisify(execFile)(POWERSHELL, [...POWERSHELL_ARGS, DELETE_SCRIPT], powerShellOptions({WORK: work}));
    }
    await fs.promises.rm(recordFile, {force: true});
  } catch (error) {
    console.error(error);
  }
}

// markit のフォルダを使用中にしないよう、作業フォルダは Windows のフォルダにする。
// PSModulePath は、PowerShell 7 から起動されたときに別の版のものが入っていて、付属の PowerShell が困ることがあるので渡さない
function powerShellOptions(values: Record<string, string>) {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (name.toUpperCase() !== 'PSMODULEPATH') {
      env[name] = value;
    }
  }
  for (const [name, value] of Object.entries(values)) {
    env[`MARKIT_UPDATE_${name}`] = value;
  }
  return {cwd: SYSTEM_FOLDER, env, windowsHide: true};
}
