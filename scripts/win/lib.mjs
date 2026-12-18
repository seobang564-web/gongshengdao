/**
 * Windows 批处理（15 号分支）共用的小工具：跑命令、记日志和耗时、写汇总 JSON。
 * 只在 Windows 上用（scripts/win/*.bat → node scripts/win/*.mjs），Mac 上可以 --dry 看看会跑什么。
 *
 * 结果都写在源码根目录的 results\ 下：每一步一个 .log，外加 <阶段>_summary.json；3-collect.bat 把它打包传回 Mac。
 * 日志里不放用户名：输出里的源码目录、用户主目录换成 <源码>、~。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const RESULTS = join(ROOT, 'results')
export const IS_WIN = process.platform === 'win32'
export const DRY = process.argv.includes('--dry')
mkdirSync(RESULTS, { recursive: true })

const HOME = homedir()
/** 输出里去掉本机路径（源码目录、用户主目录），免得用户名跟着证据进仓库 */
export function scrub(text) {
  let t = text.split(ROOT).join('<源码>')
  if (HOME) t = t.split(HOME).join('~')
  return t
}

export function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

/**
 * 跑一条命令（shell 里跑，Windows 上 npm / npx 是 .cmd），输出同时打到屏幕和 results\<name>.log。
 * 返回 { name, ok, code, seconds, log }；不抛错，失败了接着跑下一步由调用方决定。
 */
export function run(name, command, { env = {}, cwd = ROOT, timeoutMin = 30 } = {}) {
  const log = join(RESULTS, `${name}.log`)
  console.log(`\n==== ${name}\n$ ${command}`)
  if (DRY) return Promise.resolve({ name, ok: true, code: 0, seconds: 0, log: null, dry: true })
  const out = createWriteStream(log)
  const t0 = Date.now()
  return new Promise((done) => {
    const child = spawn(command, { cwd, shell: true, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', ...env } })
    const timer = setTimeout(() => {
      out.write(`\n[超时 ${timeoutMin} 分钟，结束]\n`)
      child.kill()
    }, timeoutMin * 60_000)
    const pipe = (chunk) => {
      const s = scrub(chunk.toString('utf8'))
      process.stdout.write(s)
      out.write(s)
    }
    child.stdout.on('data', pipe)
    child.stderr.on('data', pipe)
    child.on('close', (code) => {
      clearTimeout(timer)
      const seconds = Math.round((Date.now() - t0) / 1000)
      out.end(`\n[退出码 ${code}，${seconds} 秒]\n`)
      console.log(`---- ${name}: ${code === 0 ? '通过' : `没通过（退出码 ${code}）`}，${seconds} 秒`)
      done({ name, ok: code === 0, code, seconds, log: `results/${name}.log` })
    })
  })
}

export function writeSummary(phase, steps, extra = {}) {
  const ok = steps.every((s) => s.ok || s.optional)
  const file = join(RESULTS, `${phase}_summary.json`)
  const report = { phase, ok, at: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, ...extra, steps }
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`\n==== ${phase}：${ok ? '全部通过' : '有没通过的，见下面'}`)
  for (const s of steps) console.log(`  ${s.ok ? 'OK  ' : s.optional ? '跳过' : '失败'}  ${s.name}${s.seconds ? `（${s.seconds} 秒）` : ''}${s.note ? `  ${s.note}` : ''}`)
  console.log(`汇总：${file}`)
  return ok
}

/** .venv 里的 Python */
export const VENV_PY = IS_WIN ? join(ROOT, '.venv', 'Scripts', 'python.exe') : join(ROOT, '.venv', 'bin', 'python')
export const q = (p) => `"${p}"`

/** 装好的共生岛：%LOCALAPPDATA%\Programs\<安装目录>\gongshengdao.exe；没装就用 dist\installer\win-unpacked */
/** 装好的程序在哪：命令行给的 → 系统「卸载程序」登记的安装位置（自选目录也找得到，Windows 1201 复测提的）
 *  → 默认的 %LOCALAPPDATA%\Programs\* → 本机刚打出来的 win-unpacked */
export function findApp(given) {
  if (given && existsSync(given)) return given
  const reg = installedByRegistry()
  if (reg) return reg
  const base = join(process.env.LOCALAPPDATA ?? '', 'Programs')
  if (existsSync(base)) {
    for (const d of readdirSync(base)) {
      const exe = join(base, d, 'gongshengdao.exe')
      if (existsSync(exe)) return exe
    }
  }
  const unpacked = join(ROOT, 'dist', 'installer', 'win-unpacked', 'gongshengdao.exe')
  return existsSync(unpacked) ? unpacked : null
}

/** electron-builder 的 NSIS 卸载项里一定有 DisplayIcon（「…\\gongshengdao.exe,0」），InstallLocation 不一定在同一项
 *  （Windows 1754 实测装到 D 盘时没有）：两个都读，DisplayIcon 去掉「,0」就是 exe 路径。补丁由 Windows 测试那边写好并实测过 */
function installedByRegistry() {
  if (process.platform !== 'win32') return null
  const keys = ['HKCU', 'HKLM'].map((h) => `'${h}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'`).join(',')
  const cmd =
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ' +
    `Get-ItemProperty ${keys} -ErrorAction SilentlyContinue | ` +
    "Where-Object { $_.DisplayIcon -like '*gongshengdao.exe*' } | " +
    'ForEach-Object { $_.DisplayIcon; $_.InstallLocation }'
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd], { encoding: 'utf8', windowsHide: true, timeout: 20_000 })
  for (const line of (r.stdout ?? '').split(/\r?\n/)) {
    const path = line.trim().replace(/,\s*-?\d+$/, '').trim().replace(/^"|"$/g, '')
    if (!isAbsolute(path)) continue
    const exe = basename(path).toLowerCase() === 'gongshengdao.exe' ? path : join(path, 'gongshengdao.exe')
    if (existsSync(exe)) return exe
  }
  return null
}
