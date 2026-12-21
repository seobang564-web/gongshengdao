/**
 * 把 build/icon.svg 画成 build/icon.png（512×512）：electron-builder 打 Windows 安装包时自己转成 .ico。
 * 用法：node_modules/.bin/electron scripts/make-icon.cjs
 * 改了 icon.svg 再跑一次，png 进仓库（Windows 上打包不用再画）。
 */
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const svg = readFileSync(join(__dirname, '..', 'build', 'icon.svg'), 'utf8')
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  const html = `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="512" height="512" ')}</body></html>`
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 300))
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 })
  const out = join(__dirname, '..', 'build', 'icon.png')
  writeFileSync(out, img.resize({ width: 512, height: 512 }).toPNG())
  console.log(out, img.getSize())
  app.quit()
})
