/**
 * 在 Mac 上打一个 Windows x64 免安装包（12 号分支：给用户在 Windows 上跑桌面层验证和验收；正式安装包是 15 号）。
 *
 *   node scripts/pack-win.mjs           先 electron-vite build，再打包 → dist/gsd-desktop-test-win-x64.zip
 *   node scripts/pack-win.mjs --asar    只重打 app.asar，另出 dist/gsd-desktop-update.zip（app.asar + 启动脚本 + 说明，
 *                                       几 MB，解压到旧包的文件夹里覆盖）；koffi 的 Windows 模块从旧包里取，不再下载
 *
 * 做的事：
 *   1. 官方 Electron（版本和 node_modules/electron 一致）的 win32-x64 zip：@electron/get 下载并按 SHASUMS256 校验，有缓存就不再下
 *   2. koffi 的 Windows 平台包 @koromix/koffi-win32-x64：npm pack 下载（版本和 koffi 一致）
 *   3. out/ + package.json + koffi 打成 resources/app.asar，原生模块（*.node）放 app.asar.unpacked（ADR-008 清单第 7 项）
 *   4. 两个启动脚本（只有 ASCII，免得 cmd 和解压时中文乱码）和一份中文说明
 * 视频不进包：桌面窗口直接读 Windows 上的 D:\gsd_island\output\video、D:\gsd_classroom_v2\output\video、D:\gsd_cabin\output\video
 * （13 号起可以在 设置 → 资源目录 改）。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { downloadArtifact } from '@electron/get'
import { createPackageWithOptions, extractAll } from '@electron/asar'

const ROOT = resolve(import.meta.dirname, '..')
const DIST = join(ROOT, 'dist')
const NAME = 'gsd-desktop-test'
const OUT = join(DIST, NAME)
const EXE = 'gongshengdao.exe'
const asarOnly = process.argv.includes('--asar')

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const electronVersion = JSON.parse(readFileSync(join(ROOT, 'node_modules/electron/package.json'), 'utf8')).version
const koffiVersion = JSON.parse(readFileSync(join(ROOT, 'node_modules/koffi/package.json'), 'utf8')).version
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

const step = (s) => console.log(`\n== ${s}`)

step('electron-vite build')
execFileSync(join(ROOT, 'node_modules/.bin/electron-vite'), ['build'], { cwd: ROOT, stdio: 'inherit' })

if (!asarOnly) {
  step(`Electron ${electronVersion} win32-x64`)
  const zip = await downloadArtifact({ version: electronVersion, platform: 'win32', arch: 'x64', artifactName: 'electron' })
  console.log(zip)
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  execFileSync('ditto', ['-x', '-k', zip, OUT])
  renameSync(join(OUT, 'electron.exe'), join(OUT, EXE))
  rmSync(join(OUT, 'resources', 'default_app.asar'), { force: true })
}
if (!existsSync(join(OUT, EXE))) throw new Error('还没有完整的包：先不带 --asar 跑一次')

step('app.asar')
const tmp = mkdtempSync(join(tmpdir(), 'gsd-pack-'))
const app = join(tmp, 'app')
mkdirSync(join(app, 'node_modules', '@koromix'), { recursive: true })
cpSync(join(ROOT, 'out'), join(app, 'out'), { recursive: true })
writeFileSync(
  join(app, 'package.json'),
  JSON.stringify(
    { name: pkg.name, productName: '共生岛', version: pkg.version, description: pkg.description, main: pkg.main, dependencies: { koffi: koffiVersion } },
    null,
    2,
  ),
)
// koffi 本体（JS 部分，不带别的平台的原生模块）+ Windows x64 的原生模块
cpSync(join(ROOT, 'node_modules/koffi'), join(app, 'node_modules/koffi'), { recursive: true, filter: (src) => !src.includes(`${'/'}build${'/'}`) })
const KOFFI_WIN = 'node_modules/@koromix/koffi-win32-x64'
const oldAsar = join(OUT, 'resources', 'app.asar')
const oldKoffi = (() => {
  if (!asarOnly || !existsSync(oldAsar)) return null
  // 旧包里已经有同版本的 Windows 模块：解出来用（extractAll 会从 app.asar.unpacked 里取原生模块）
  const dir = join(tmp, 'old')
  extractAll(oldAsar, dir)
  const p = join(dir, KOFFI_WIN)
  const v = existsSync(join(p, 'package.json')) ? JSON.parse(readFileSync(join(p, 'package.json'), 'utf8')).version : null
  return v === koffiVersion ? p : null
})()
if (oldKoffi) cpSync(oldKoffi, join(app, KOFFI_WIN), { recursive: true })
else {
  const packDir = join(tmp, 'pack')
  mkdirSync(packDir)
  execFileSync(npm, ['pack', `@koromix/koffi-win32-x64@${koffiVersion}`, '--pack-destination', packDir, '--silent'], { cwd: tmp, stdio: 'inherit' })
  const tgz = readdirSync(packDir).find((f) => f.endsWith('.tgz'))
  execFileSync('tar', ['-xzf', join(packDir, tgz), '-C', packDir])
  cpSync(join(packDir, 'package'), join(app, KOFFI_WIN), { recursive: true })
}

const res = join(OUT, 'resources')
rmSync(join(res, 'app.asar'), { force: true })
rmSync(join(res, 'app.asar.unpacked'), { recursive: true, force: true })
await createPackageWithOptions(app, join(res, 'app.asar'), { unpack: '*.node' })
rmSync(tmp, { recursive: true, force: true })
console.log(`app.asar ${(statSync(join(res, 'app.asar')).size / 1e6).toFixed(1)} MB`)

step('启动脚本与说明')
const bat = (args, extra = '') =>
  [
    '@echo off',
    'rem Gongshengdao desktop test (feat/desktop-window, feat/player). Data goes to %LOCALAPPDATA%\\gsd-desktop-test',
    'set GSD_USER_DATA=%LOCALAPPDATA%\\gsd-desktop-test',
    'set GSD_DESKTOP_DEBUG=1',
    extra,
    `start "" "%~dp0${EXE}" ${args}`,
    '',
  ]
    .filter((l) => l !== '')
    .join('\r\n') + '\r\n'
const BATS = ['1-desktop-probe.bat', '2-start-app.bat', '3-retest-explorer.bat', '4-player-acceptance.bat']
writeFileSync(join(OUT, BATS[0]), bat('--desktop-probe'))
writeFileSync(join(OUT, BATS[1]), bat(''))
// 复测：只做环境、嵌入、资源管理器重启、改缩放（2026-12-04 第一轮里没过 / 没做的）
writeFileSync(join(OUT, BATS[2]), bat('--desktop-probe --probe-only=explorer,scale'))
// 13 号：播放器自动验收（约 6 分钟，不开主窗口，结果在桌面「共生岛播放器验证」）
writeFileSync(join(OUT, BATS[3]), bat('--player-acceptance'))
writeFileSync(join(OUT, '说明.txt'), '\ufeff' + readFileSync(join(ROOT, 'scripts', 'pack-win-readme.txt'), 'utf8').replace(/\n/g, '\r\n'))

if (asarOnly) {
  step('更新包')
  const stage = mkdtempSync(join(tmpdir(), 'gsd-update-'))
  const root = join(stage, NAME)
  mkdirSync(join(root, 'resources'), { recursive: true })
  cpSync(join(res, 'app.asar'), join(root, 'resources', 'app.asar'))
  for (const f of [...BATS, '说明.txt']) cpSync(join(OUT, f), join(root, f))
  const upd = join(DIST, 'gsd-desktop-update.zip')
  rmSync(upd, { force: true })
  execFileSync('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', root, upd])
  rmSync(stage, { recursive: true, force: true })
  console.log(`${upd}  ${(statSync(upd).size / 1e6).toFixed(1)} MB`)
} else {
  step('zip')
  const zipOut = join(DIST, `${NAME}-win-x64.zip`)
  rmSync(zipOut, { force: true })
  execFileSync('ditto', ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', OUT, zipOut])
  console.log(`${zipOut}  ${(statSync(zipOut).size / 1e6).toFixed(1)} MB`)
}
