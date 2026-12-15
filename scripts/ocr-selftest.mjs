/**
 * 识别服务自检（15 号分支）：拉起 PyInstaller 打好的 gsd-ocr.exe（或开发时的 python main.py），走一遍主进程会用的方法：
 *   ping（中文来回）、version、timetable.deps、timetable.warmup（加载 PP-OCR 模型，计时）、
 *   timetable.recognize（测试夹具里的合成课表 grid.png / photo.jpg，和 Mac 录好的 *.rec.json 比格数和文字）、
 *   embed.status、embed.texts（bge-small-zh，512 维）
 * 用法：node scripts/ocr-selftest.mjs <可执行文件> <bge 模型目录> <输出 JSON>
 *       node scripts/ocr-selftest.mjs --python <python> ...   （开发时用源码跑）
 * 只记数字和对错，不记识别出来的字。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
let command
let cmdArgs = []
if (args[0] === '--python') {
  command = args[1]
  cmdArgs = [join(ROOT, 'services', 'ocr', 'main.py')]
  args.splice(0, 2)
} else {
  command = args.shift()
}
const modelDir = args[0] ? resolve(args[0]) : null
const outFile = args[1] ? resolve(args[1]) : null
if (!command || !modelDir || !outFile) {
  console.error('用法：node scripts/ocr-selftest.mjs <gsd-ocr.exe> <模型目录> <输出.json>')
  process.exit(2)
}

command = resolve(command)
const child = spawn(command, cmdArgs, {
  cwd: cmdArgs.length ? join(ROOT, 'services', 'ocr') : dirname(command),
  windowsHide: true,
  env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
})
child.on('error', (e) => {
  console.error(`拉不起来：${e.message}`)
  writeFileSync(outFile, JSON.stringify({ ok: false, error: `spawn: ${e.code ?? e.message}` }, null, 2) + '\n', 'utf8')
  console.log('OCR_SELFTEST_FAIL')
  process.exit(1)
})
let stderrTail = ''
child.stderr.on('data', (b) => (stderrTail = (stderrTail + b.toString('utf8')).slice(-4000)))
const lines = createInterface({ input: child.stdout })
const waiting = new Map()
let ready = null
const readyP = new Promise((r) => (ready = r))
lines.on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.event === 'ready') return ready(msg)
  const w = waiting.get(msg.id)
  if (w) {
    waiting.delete(msg.id)
    w(msg)
  }
})
let nextId = 1
function call(method, params, timeoutMs = 120_000) {
  const id = nextId++
  const t0 = performance.now()
  return new Promise((res) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      res({ ok: false, error: { code: 'timeout' }, ms: timeoutMs })
    }, timeoutMs)
    waiting.set(id, (m) => {
      clearTimeout(timer)
      res({ ...m, ms: Math.round(performance.now() - t0) })
    })
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  })
}

const report = { at: new Date().toISOString(), platform: `${process.platform} ${process.arch}`, checks: {} }
const t0 = performance.now()
const hello = await Promise.race([readyP, new Promise((r) => setTimeout(() => r(null), 60_000))])
report.startMs = Math.round(performance.now() - t0)
report.ready = hello ? { service: hello.service, version: hello.version, python: hello.python } : null
const C = report.checks
if (hello) {
  const echo = '你好，伊蕾娜'
  const p = await call('ping', { echo })
  C.ping = { ok: p.ok && p.result?.echo === echo, ms: p.ms }
  const v = await call('version', {})
  C.version = { ok: v.ok, ...(v.result ?? {}) }
  const d = await call('timetable.deps', {})
  C.deps = { ok: d.ok && d.result?.ok === true, missing: d.result?.missing ?? null, versions: d.result?.versions ?? null }
  const w = await call('timetable.warmup', {})
  C.warmup = { ok: w.ok && w.result?.ok === true, ms: w.ms, error: w.error ?? null }
  const work = mkdtempSync(join(tmpdir(), 'gsd-ocr-selftest-'))
  C.recognize = []
  for (const name of ['grid.png', 'photo.jpg', 'borderless.png']) {
    const fx = join(ROOT, 'tests', 'fixtures', 'timetable-import', name)
    const r = await call('timetable.recognize', { path: fx, workDir: work, mode: 'auto' })
    const ref = JSON.parse(readFileSync(fx.replace(/\.(png|jpg)$/, '.rec.json'), 'utf8'))
    // 格子里的字（切格成功）+ 散的文字块（坐标聚类用）
    const texts = (rec) => [...(rec.cells ?? []).flatMap((c) => (c.lines ?? []).map((l) => `${c.id}:${l.text}`)), ...(rec.blocks ?? []).map((b) => `b:${b.text}`)]
    const got = r.ok ? texts(r.result) : []
    const want = texts(ref)
    const wantSet = new Set(want)
    const same = got.filter((t) => wantSet.has(t)).length
    C.recognize.push({
      image: name,
      ok: r.ok,
      ms: r.ms,
      method: r.result?.method ?? null,
      cells: r.result?.cells?.length ?? null,
      cellsOnMac: ref.cells?.length ?? null,
      lines: got.length,
      linesOnMac: want.length,
      sameAsMac: want.length ? Math.round((same / want.length) * 1000) / 1000 : null,
      error: r.ok ? null : r.error,
    })
  }
  rmSync(work, { recursive: true, force: true })
  const es = await call('embed.status', { modelDir })
  C.embedStatus = { ok: es.ok && es.result?.deps === true && es.result?.model === true, result: es.result ?? null, error: es.error ?? null }
  const et = await call('embed.texts', { modelDir, texts: ['下周三交实验报告', '周三要交实验报告'] }, 180_000)
  C.embedTexts = { ok: et.ok && et.result?.dim === 512 && et.result?.vectors?.length === 2, ms: et.ms, dim: et.result?.dim ?? null, error: et.error ?? null }
}
child.stdin.end()
report.ok =
  !!hello &&
  C.ping?.ok &&
  C.deps?.ok &&
  C.warmup?.ok &&
  C.recognize?.every((r) => r.ok && r.lines > 0) &&
  C.embedStatus?.ok &&
  C.embedTexts?.ok
if (!report.ok) report.stderrTail = stderrTail.split(ROOT).join('<源码>')
writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log(JSON.stringify(report, null, 2))
console.log(report.ok ? 'OCR_SELFTEST_PASS' : 'OCR_SELFTEST_FAIL')
setTimeout(() => process.exit(report.ok ? 0 : 1), 500)
