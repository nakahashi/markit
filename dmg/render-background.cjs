// background.html を dmg の背景用の PNG（等倍と Retina 用の 2 倍）にする
const {app, BrowserWindow} = require('electron')
const {writeFileSync} = require('node:fs')
const path = require('node:path')

const width = 660
const height = 500

app.commandLine.appendSwitch('force-device-scale-factor', '2')

const render = async () => {
  await app.whenReady()
  const win = new BrowserWindow({width, height, useContentSize: true, frame: false, show: false})
  await win.loadFile(path.join(__dirname, 'background.html'))
  const image = await win.webContents.capturePage()
  const save = (name, scale) => {
    const resized = image.resize({width: width * scale, height: height * scale, quality: 'best'})
    writeFileSync(path.join(__dirname, name), resized.toPNG({scaleFactor: image.getScaleFactors()[0]}))
  }
  save('background.png', 1)
  save('background@2x.png', 2)
  app.quit()
}

render().catch((error) => {
  console.error(error)
  app.exit(1)
})
