// package-lock.json で版が変わったパッケージが、公開から .npmrc の min-release-age の日数たっているかを確かめる
// 使い方: node .github/scripts/release-age.mjs <変更前の lock> <変更後の lock>
// 依存パッケージは使わない（npm ci の前に動かすため）
import {appendFileSync, readFileSync} from 'node:fs'
import process from 'node:process'

const REGISTRY = 'https://registry.npmjs.org/'
const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000
const CONCURRENCY = 8

const [basePath, headPath] = process.argv.slice(2)
if (!basePath || !headPath) {
  throw new Error('変更前と変更後の package-lock.json を渡してください')
}

const minDays = Number(/^min-release-age=(\d+)\s*$/m.exec(readFileSync('.npmrc', 'utf8'))?.[1])
if (!Number.isInteger(minDays)) {
  throw new Error('.npmrc に min-release-age がありません')
}

// 直接の依存も間接的な依存も、入るものをすべて集める
const readPackages = (file) => {
  const packages = new Map()
  for (const [location, entry] of Object.entries(JSON.parse(readFileSync(file, 'utf8')).packages)) {
    // '' は markit 自身。inBundle は親のパッケージの中に入っているもので、親の公開日で確かめられる
    if (location === '' || entry.link || entry.inBundle) {
      continue
    }
    // 別名で入れたパッケージは、name に本当の名前がある
    const name = entry.name ?? location.split('node_modules/').at(-1)
    packages.set(`${name}@${entry.version} ${entry.resolved}`, {name, version: entry.version, resolved: entry.resolved})
  }
  return packages
}

const findPublished = async ({name, version, resolved}) => {
  // npm 以外から入れるものは公開日が分からないので、人が確かめる
  if (!resolved?.startsWith(REGISTRY)) {
    return {error: `npm 以外から入れるので調べられない（${resolved}）`}
  }
  try {
    const response = await fetch(REGISTRY + name.replace('/', '%2f'), {signal: AbortSignal.timeout(30_000)})
    if (!response.ok) {
      return {error: `npm から情報を取れない（HTTP ${response.status}）`}
    }
    const published = Date.parse((await response.json()).time?.[version])
    return Number.isNaN(published) ? {error: 'npm に公開日がない'} : {published}
  } catch (error) {
    return {error: `npm から情報を取れない（${error.message}）`}
  }
}

// 分の単位に切り上げる。表示した日時には、必ず日数がたっているようにするため
const formatJst = (time) =>
  new Date(Math.ceil(time / MINUTE) * MINUTE).toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    dateStyle: 'medium',
    timeStyle: 'short'
  })

const base = readPackages(basePath)
const changed = [...readPackages(headPath)].filter(([key]) => !base.has(key)).map(([, item]) => item)

const results = []
for (let i = 0; i < changed.length; i += CONCURRENCY) {
  const group = changed.slice(i, i + CONCURRENCY)
  // 一度に問い合わせる数を抑えるため、組ごとに待つ
  // oxlint-disable-next-line no-await-in-loop
  results.push(...(await Promise.all(group.map(async (item) => ({...item, ...(await findPublished(item))})))))
}

const now = Date.now()
const rows = results.map((item) => {
  const readyAt = item.published + minDays * DAY
  return {...item, readyAt, status: item.error ? 'unknown' : readyAt > now ? 'waiting' : 'ok'}
})
const waiting = rows.filter(({status}) => status === 'waiting')
const unknown = rows.filter(({status}) => status === 'unknown')

const messages = [
  ...waiting.map(
    ({name, version, readyAt}) =>
      `${name} ${version}: 公開から ${minDays} 日たっていない。${formatJst(readyAt)}（日本時間）まで待つ`
  ),
  ...unknown.map(({name, version, error}) => `${name} ${version}: ${error}`)
]

let conclusion = `版が変わった ${rows.length} 件は、すべて公開から ${minDays} 日たっています`
if (rows.length === 0) {
  conclusion = '版が変わったパッケージはありません'
} else if (unknown.length > 0) {
  conclusion = `公開日を調べられないものが ${unknown.length} 件あります。人が確かめてください`
} else if (waiting.length > 0) {
  const last = Math.max(...waiting.map(({readyAt}) => readyAt))
  conclusion = `${formatJst(last)}（日本時間）以降にマージできます`
}

for (const message of messages) {
  console.log(`::error::${message}`)
}
console.log(conclusion)

if (process.env.GITHUB_STEP_SUMMARY) {
  const icons = {ok: '✅', waiting: '⏳', unknown: '❓'}
  const table = rows.map(
    ({name, version, published, error, status}) =>
      `| ${icons[status]} | ${name} | ${version} | ${error ?? formatJst(published)} |`
  )
  const header = ['| | パッケージ | 版 | 公開日時（日本時間） |', '|---|---|---|---|']
  const lines = [`## ${conclusion}`, '', ...(rows.length > 0 ? [...header, ...table] : []), '']
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'))
}

process.exitCode = messages.length > 0 ? 1 : 0
