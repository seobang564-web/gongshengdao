/**
 * 开发时用哪个 Python 跑识别服务（打包后是 PyInstaller 出的可执行文件，15 号分支）。
 *
 * 顺序：环境变量 GSD_PYTHON → 本目录的 .venv → 如果本目录是 git worktree，主目录的 .venv → 系统的 python3（Windows 是 python）。
 * 课表识别的依赖（OpenCV、RapidOCR）装在仓库主目录的 .venv 里（services/ocr/requirements.txt），worktree 共用这一份。
 * 系统 Python 没装这些依赖时服务照样能起来，只是识别返回 deps_missing（SPEC-0-4）。
 * 这个文件不引用 electron。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export function venvPython(dir: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? join(dir, '.venv', 'Scripts', 'python.exe') : join(dir, '.venv', 'bin', 'python')
}

/** 本目录是 git worktree 时，返回主目录；不是就返回 null（worktree 的 .git 是个文件：gitdir: <主目录>/.git/worktrees/<名字>） */
export function mainCheckout(dir: string): string | null {
  const dotGit = join(dir, '.git')
  try {
    if (!existsSync(dotGit) || statSync(dotGit).isDirectory()) return null
    const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))
    if (!m) return null
    const gitdir = isAbsolute(m[1].trim()) ? m[1].trim() : resolve(dir, m[1].trim())
    const idx = gitdir.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/')
    return idx < 0 ? null : gitdir.slice(0, idx)
  } catch {
    return null
  }
}

export function devPython(appPath: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (env.GSD_PYTHON) return env.GSD_PYTHON
  const here = venvPython(appPath, platform)
  if (existsSync(here)) return here
  const main = mainCheckout(appPath)
  if (main) {
    const there = venvPython(main, platform)
    if (existsSync(there)) return there
  }
  return platform === 'win32' ? 'python' : 'python3'
}
