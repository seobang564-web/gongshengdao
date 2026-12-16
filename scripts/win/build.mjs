/**
 * 2-build.bat：在 Windows 上打安装包（15 号分支，SPEC-DL-1）。
 *   1. PyInstaller 打识别服务 → build\ocr-dist\gsd-ocr\gsd-ocr.exe（services/ocr/gsd-ocr.spec）
 *   2. 自检打好的 gsd-ocr.exe：中文来回、OCR 依赖、加载 PP-OCR 模型、识别 3 张合成课表（和 Mac 的结果比）、bge 向量
 *   3. electron-vite build + electron-builder → dist\installer\gongshengdao-setup-<版本>-x64.exe（不签名）
 *   4. 用打好的（还没安装的）win-unpacked 跑一遍 smoke：确认 asar 里的 node:sqlite、koffi、打包的识别服务都能用
 *   5. 安装包的大小和 sha256
 * 结果：results\build_summary.json、ocr_selftest.json、smoke_packaged\、installer.json
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DRY, RESULTS, ROOT, VENV_PY, q, run, writeSummary } from './lib.mjs'

const steps = []
const pyinstaller = join(ROOT, '.venv', 'Scripts', 'pyinstaller.exe')
steps.push(
  await run('pyinstaller', `${q(pyinstaller)} services/ocr/gsd-ocr.spec --noconfirm --clean --distpath build/ocr-dist --workpath build/ocr-work`, {
    timeoutMin: 30,
  }),
)
const ocrExe = join(ROOT, 'build', 'ocr-dist', 'gsd-ocr', 'gsd-ocr.exe')
const model = join(ROOT, '.models', 'bge-small-zh-v1.5')
steps.push(await run('ocr_selftest', `node scripts/ocr-selftest.mjs ${q(ocrExe)} ${q(model)} ${q(join(RESULTS, 'ocr_selftest.json'))}`, { timeoutMin: 10 }))

steps.push(await run('electron_vite_build', 'npm run build', { timeoutMin: 10 }))
steps.push(await run('electron_builder', 'npx electron-builder --win --x64 --publish never', { timeoutMin: 30 }))

// koffi 的 Windows 原生模块要在 app.asar.unpacked 里（贴壁纸层靠它）。普通窗口模式的 smoke 用不到 koffi，查不出来少了它，
// 所以单独查一下。12-16 复测：node_modules 是目录连接（junction）时 electron-builder 漏了它，换成实体目录才对
{
  const dir = join(ROOT, 'dist', 'installer', 'win-unpacked', 'resources', 'app.asar.unpacked', 'node_modules', '@koromix', 'koffi-win32-x64')
  const found = (d) => existsSync(d) && readdirSync(d, { recursive: true }).some((f) => String(f).endsWith('.node'))
  const ok = DRY || found(dir)
  steps.push({ name: 'koffi_native', ok, note: ok ? 'koffi 的 win32-x64 原生模块在安装包里' : '安装包里没有 koffi 的 Windows 原生模块：node_modules 别用目录连接，重新 0-setup 再打' })
}

const unpacked = join(ROOT, 'dist', 'installer', 'win-unpacked', 'gongshengdao.exe')
if (DRY || existsSync(unpacked)) {
  const data = mkdtempSync(join(tmpdir(), 'gsd-smoke-packaged-'))
  const r = await run('smoke_packaged', q(unpacked), {
    env: {
      GSD_SMOKE: '1',
      GSD_USER_DATA: data,
      GSD_SMOKE_OUT: join(RESULTS, 'smoke_packaged'),
      GSD_SMOKE_FIXTURES: join(ROOT, 'tests', 'fixtures'),
      GSD_RECORD_DIR: join(data, 'records'),
    },
    timeoutMin: 15,
  })
  // 应用自己的退出码不说明问题：看它写的 smoke_win32.json
  let pass = false
  try {
    pass = JSON.parse(readFileSync(join(RESULTS, 'smoke_packaged', 'smoke_win32.json'), 'utf8')).ok === true
  } catch {
    pass = DRY
  }
  steps.push({ ...r, ok: pass, note: pass ? '安装版的 smoke 全过' : '看 results/smoke_packaged/smoke_win32.json' })
  if (!DRY) rmSync(data, { recursive: true, force: true })
} else {
  steps.push({ name: 'smoke_packaged', ok: false, note: '没有 win-unpacked\\gongshengdao.exe' })
}

const installer = (() => {
  const dir = join(ROOT, 'dist', 'installer')
  if (!existsSync(dir)) return null
  const f = readdirSync(dir).find((x) => /^gongshengdao-setup-.*\.exe$/.test(x))
  return f ? join(dir, f) : null
})()
if (installer) {
  const sha256 = await new Promise((res, rej) => {
    const h = createHash('sha256')
    createReadStream(installer)
      .on('data', (b) => h.update(b))
      .on('end', () => res(h.digest('hex')))
      .on('error', rej)
  })
  const info = { file: installer.slice(ROOT.length + 1), bytes: statSync(installer).size, mb: Math.round(statSync(installer).size / 1048576), sha256 }
  writeFileSync(join(RESULTS, 'installer.json'), JSON.stringify(info, null, 2) + '\n')
  steps.push({ name: 'installer', ok: true, note: `${info.file}，${info.mb} MB` })
} else if (!DRY) {
  steps.push({ name: 'installer', ok: false, note: '没找到安装包' })
}

const ok = writeSummary('build', steps)
console.log(ok ? `\n安装包：${installer}\n下一步：3-collect.bat 把结果发回来` : '\n有没通过的，3-collect.bat 把结果发回来')
process.exitCode = ok ? 0 : 1
