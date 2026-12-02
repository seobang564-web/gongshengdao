/**
 * 7 号分支（提醒）的证据：跑提醒的两组测试（加上事件结构），把结果写进 evidence/reminders/。
 *
 * 怎么运行
 *   npm run evidence:reminders
 *
 * 输出（evidence/reminders/）
 *   reminders_scenarios.json  用可注入时钟跑的各个场景：上课前提醒、超时问进度、截止风险动态间隔的完整时间线（两天半）、
 *                             最短间隔、知道了不解除、暂停到今晚 / 明早、睡觉时段不打扰、重启 / 睡眠唤醒不补发
 *   vitest_<平台>.txt          三组测试的输出（规则纯函数、主进程服务、事件结构）
 * 截图和 smoke_<平台>.json 由 GSD_SMOKE_OUT=evidence/reminders npm run smoke 生成（见 evidence/README.md）。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'reminders')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/reminders-rules.test.ts', 'tests/reminders-service.test.ts', 'tests/events.test.ts']
const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=verbose', ...files], {
  cwd: root,
  env: { ...process.env, GSD_EVIDENCE_DIR: outDir, NO_COLOR: '1', FORCE_COLOR: '0' },
  encoding: 'utf8',
})
const output = (r.stdout ?? '') + (r.stderr ?? '')
process.stdout.write(output)
// 去掉每次都不一样的耗时和时间戳，证据文件只在结果变了时才变
// 也去掉本机的绝对路径（仓库是公开的）
const stable = output
  .replaceAll(root, '<仓库>')
  .replace(/^\s*(Start at|Duration).*$/gm, '')
  .replace(/ \d+ms$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
writeFileSync(join(outDir, `vitest_${process.platform}.txt`), stable.trim() + '\n', 'utf8')
console.log(r.status === 0 ? `全部通过 → ${outDir}` : `有测试没通过 → ${outDir}`)
process.exit(r.status ?? 1)
