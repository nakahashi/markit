// note.svg から、アプリ・Windows のトレイ・紹介ページのアイコンを作る。
// .icns は iconutil を使うので、macOS のときだけ作る
const {app, BrowserWindow} = require('electron')
const {execFileSync} = require('node:child_process')
const {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs')
const {tmpdir} = require('node:os')
const path = require('node:path')

const svg = readFileSync(path.join(__dirname, 'note.svg'), 'utf8')
// トレイ用と Windows 用は、周りの余白を切り落とす
const trimmed = svg.replace('viewBox="0 0 1024 1024"', 'viewBox="100 100 824 824"')
// favicon は土台と傾きをなくして、付箋（580 四方）を端まで広げる
const noteOnly = svg
  .replace(/<rect [^>]*fill="url\(#base\)"[^>]*\/>/, '')
  .replace(' rotate(-6)', '')
  .replace('viewBox="0 0 1024 1024"', 'viewBox="222 222 580 580"')

// PNG を並べて、Windows のアイコン（.ico）の形式にまとめる
const toIco = (sizes, pngs) => {
  const header = Buffer.alloc(6 + 16 * pngs.length)
  header.writeUInt16LE(1, 2) // 種類: アイコン
  header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach((png, i) => {
    const entry = 6 + 16 * i
    // 幅と高さ。256 は 0 と書く決まり
    header.writeUInt8(sizes[i] % 256, entry)
    header.writeUInt8(sizes[i] % 256, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...pngs])
}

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

  const icoSizes = [16, 24, 32, 48, 64, 128, 256]
  const icoDir = mkdtempSync(path.join(tmpdir(), 'markit-ico-'))
  try {
    const pngs = []
    for (const size of icoSizes) {
      const file = path.join(icoDir, `${size}.png`)
      await save(trimmed, size, file)
      pngs.push(readFileSync(file))
    }
    writeFileSync(path.join(__dirname, 'note.ico'), toIco(icoSizes, pngs))
  } finally {
    rmSync(icoDir, {recursive: true, force: true})
  }

  await save(trimmed, 16, path.join(__dirname, 'tray.png'))
  await save(trimmed, 32, path.join(__dirname, 'tray@2x.png'))
  await save(svg, 360, path.join(__dirname, '../site/note.png'))
  await save(noteOnly, 96, path.join(__dirname, '../site/favicon.png'))

  if (process.platform !== 'darwin') {
    app.quit()
    return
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
  app.quit()
}

render().catch((error) => {
  console.error(error)
  app.exit(1)
})
