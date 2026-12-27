// note.svg から、アプリ・Windows のトレイ・紹介ページのアイコンを作る（iconutil を使うので macOS 専用）
const {app, BrowserWindow} = require('electron')
const {execFileSync} = require('node:child_process')
const {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs')
const {tmpdir} = require('node:os')
const path = require('node:path')

const svg = readFileSync(path.join(__dirname, 'note.svg'), 'utf8')
// 小さく表示するトレイ用は、周りの余白を切り落とす
const trimmed = svg.replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"')
// favicon は土台と傾きをなくして、付箋（580 四方）を端まで広げる
const noteOnly = svg
  .replace(/<rect [^>]*fill="url\(#base\)"[^>]*\/>/, '')
  .replace(' rotate(-6)', '')
  .replace('viewBox="0 0 1024 1024"', 'viewBox="222 222 580 580"')

const render = async () => {
  await app.whenReady()
  const win = new BrowserWindow({show: false})
  await win.loadURL('about:blank')

  const save = async (source, size, file) => {
    const sized = source.replace('<svg ', `<svg width="${size}" height="${size}" `)
    const url = `data:image/svg+xml;base64,${Buffer.from(sized).toString('base64')}`
    const png = await win.webContents.executeJavaScript(`(async () => {
      const image = new Image()
      image.src = '${url}'
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = ${size}
      canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
      return canvas.toDataURL('image/png')
    })()`)
    writeFileSync(file, Buffer.from(png.split(',')[1], 'base64'))
  }

  const work = mkdtempSync(path.join(tmpdir(), 'markit-icons-'))
  try {
    const iconset = path.join(work, 'note.iconset')
    mkdirSync(iconset)
    for (const size of [16, 32, 128, 256, 512]) {
      await save(svg, size, path.join(iconset, `icon_${size}x${size}.png`))
      await save(svg, size * 2, path.join(iconset, `icon_${size}x${size}@2x.png`))
    }
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(__dirname, 'note.icns')])
  } finally {
    rmSync(work, {recursive: true, force: true})
  }

  await save(trimmed, 16, path.join(__dirname, 'tray.png'))
  await save(trimmed, 32, path.join(__dirname, 'tray@2x.png'))
  await save(svg, 360, path.join(__dirname, '../site/note.png'))
  await save(noteOnly, 96, path.join(__dirname, '../site/favicon.png'))
  app.quit()
}

render().catch((error) => {
  console.error(error)
  app.exit(1)
})
