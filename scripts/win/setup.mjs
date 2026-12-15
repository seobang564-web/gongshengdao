/**
 * 0-setup.bat：在 Windows 上装开发依赖（一次）。要先装好 Node.js 24 和 Python 3.13（用户自己下载安装）。
 *   1. 查 Node、Python 版本
 *   2. npm ci（按 package-lock.json 装，含 Electron Windows 版、electron-builder；联网，约 400 MB）
 *   3. Electron 本体没下下来就补跑它的安装脚本（新版 npm 可能不跑依赖的安装脚本）
 *   4. .venv + pip 装识别服务依赖和 PyInstaller（联网，约 120 MB）
 *   5. 查 bge-small-zh 向量模型在不在（源码包里从 Mac 带过来，不再下载）
 * 结果：results\setup_summary.json 和每一步的 .log
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DRY, ROOT, run, VENV_PY, q, writeSummary } from './lib.mjs'

const steps = []
const extra = {}

const major = Number(process.versions.node.split('.')[0])
extra.nodeVersion = process.version
steps.push({ name: 'node_version', ok: major >= 24, note: major >= 24 ? process.version : `要 Node 24 以上，现在是 ${process.version}` })

// Python：优先 py 启动器选 3.13，没有就用 PATH 里的 python
let py = null
for (const cand of ['py -3.13', 'py -3', 'python']) {
  const r = await run(`python_probe_${cand.replace(/\W+/g, '_')}`, `${cand} -c "import sys; print(sys.version)"`, { timeoutMin: 1 })
  if (r.ok) {
    py = cand
    break
  }
}
steps.push({ name: 'python', ok: !!py, note: py ?? '没找到 Python（装 Python 3.13，安装时勾上 Add python.exe to PATH）' })
extra.python = py

steps.push(await run('npm_ci', 'npm ci --no-audit --no-fund', { timeoutMin: 40 }))

const electronPath = join(ROOT, 'node_modules', 'electron', 'path.txt')
if (!DRY && !existsSync(electronPath)) {
  steps.push(await run('electron_install', `node ${q(join(ROOT, 'node_modules', 'electron', 'install.js'))}`, { timeoutMin: 15 }))
}
const electronOk = DRY || existsSync(electronPath)
steps.push({ name: 'electron_binary', ok: electronOk, note: electronOk ? (DRY ? '' : readFileSync(electronPath, 'utf8').trim()) : 'Electron 本体没装上' })

const koffiWin = join(ROOT, 'node_modules', '@koromix', 'koffi-win32-x64')
steps.push({ name: 'koffi_win32', ok: DRY || existsSync(koffiWin), note: 'koffi 的 Windows 原生模块（桌面层要用）' })

if (py) {
  if (!existsSync(VENV_PY)) steps.push(await run('venv', `${py} -m venv .venv`, { timeoutMin: 5 }))
  steps.push(
    await run(
      'pip_install',
      `${q(VENV_PY)} -m pip install --disable-pip-version-check -r services/ocr/requirements.txt -r services/ocr/requirements-build.txt`,
      { timeoutMin: 30 },
    ),
  )
  steps.push(await run('pip_freeze', `${q(VENV_PY)} -m pip freeze`, { timeoutMin: 2 }))
}

const model = join(ROOT, '.models', 'bge-small-zh-v1.5', 'model.onnx')
steps.push({ name: 'bge_model', ok: DRY || existsSync(model), note: '记忆的向量模型（源码包里带着）' })

const ok = writeSummary('setup', steps, extra)
console.log(ok ? '\n装好了。下一步：双击 1-verify.bat' : '\n有没装好的，把 results 文件夹打包（3-collect.bat）发回来看看')
process.exitCode = ok ? 0 : 1
