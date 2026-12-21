/**
 * 在 Mac 上打「源码包」给 Windows（15 号分支）：用户解压后双击 0-setup / 1-verify / 2-build，在 Windows 上测试和打安装包。
 *
 *   node scripts/pack-src.mjs            → dist/gsd-src-<日期>.zip（约 100 MB）
 *   node scripts/pack-src.mjs --update   → dist/gsd-src-update-<日期>.zip（不带向量模型，几 MB；解压到旧的源码文件夹上覆盖）
 *
 * 包里有：工作区里 git 管着的和新加的文件（不含 .gitignore 掉的），但不带 docs/、blender/、evidence/（Windows 上用不着，
 * 而且那里面有中文文件名，Windows 资源管理器解压可能乱码）；仓库主目录的 .models/bge-small-zh-v1.5（记忆的向量模型，
 * 不进 Git）；app/renderer/public/local/ 的头像（有版权，不进 Git，只给这个私下的安装包用）；scripts/win/ 里的批处理和说明放到根目录。
 * 不带 node_modules、.venv、视频。
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** worktree 的主目录（.models、头像都只在主目录有）；和 app/main/ocr-python.ts 的 mainCheckout 一样 */
function mainCheckout(dir) {
  const dotGit = join(dir, '.git')
  if (!existsSync(dotGit) || statSync(dotGit).isDirectory()) return null
  const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'))
  if (!m) return null
  const gitdir = isAbsolute(m[1].trim()) ? m[1].trim() : resolve(dir, m[1].trim())
  const idx = gitdir.replace(/\\/g, '/').lastIndexOf('/.git/worktrees/')
  return idx < 0 ? null : gitdir.slice(0, idx)
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const update = process.argv.includes('--update')
const d = new Date()
const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
const name = update ? `gsd-src-update-${day}` : `gsd-src-${day}`
const stage = join(tmpdir(), `gsd-pack-src-${process.pid}`)
const top = join(stage, 'gongshengdao')
rmSync(stage, { recursive: true, force: true })
mkdirSync(top, { recursive: true })

const files = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !/^(docs|blender|evidence)\//.test(f) && existsSync(join(ROOT, f)))
const nonAscii = files.filter((f) => /[^\x20-\x7e]/.test(f))
if (nonAscii.length) throw new Error(`包里有非 ASCII 的文件名，Windows 解压可能乱码：\n${nonAscii.join('\n')}`)
for (const f of files) {
  mkdirSync(dirname(join(top, f)), { recursive: true })
  cpSync(join(ROOT, f), join(top, f))
}
for (const f of ['0-setup.bat', '1-verify.bat', '2-build.bat', '3-collect.bat', '5-netcapture.bat', '6-debug-start.bat', 'README-windows.txt', 'README-round3.txt']) cpSync(join(ROOT, 'scripts', 'win', f), join(top, f))

const main = mainCheckout(ROOT) ?? ROOT
const local = join(main, 'app', 'renderer', 'public', 'local')
if (existsSync(local)) cpSync(local, join(top, 'app', 'renderer', 'public', 'local'), { recursive: true })
if (!update) {
  const model = join(main, '.models', 'bge-small-zh-v1.5')
  if (!existsSync(join(model, 'model.onnx'))) throw new Error(`没有向量模型：${model}（先跑 services/ocr/tools/fetch_embed_model.py）`)
  cpSync(model, join(top, '.models', 'bge-small-zh-v1.5'), { recursive: true })
}

mkdirSync(join(ROOT, 'dist'), { recursive: true })
const zip = join(ROOT, 'dist', `${name}.zip`)
rmSync(zip, { force: true })
execFileSync('zip', ['-qrX', zip, 'gongshengdao'], { cwd: stage })
rmSync(stage, { recursive: true, force: true })
console.log(`${zip}  ${Math.round(statSync(zip).size / 1048576)} MB，${files.length} 个源码文件${update ? '（更新包，不带模型）' : ''}`)
