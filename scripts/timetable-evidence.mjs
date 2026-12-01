/**
 * 2 号分支（课表数据与时间换算）的证据：跑课表的四组测试，把逐条结果写进 evidence/timetable_core/。
 *
 * 怎么运行
 *   npm run evidence:timetable
 *
 * 输出（evidence/timetable_core/）
 *   weeks_cases.json        SPEC-TT-3：开题 3.3 全部写法 + 边界写法，逐条的期望和实际
 *   weeks_roundtrip.json    1000 个随机位图的规范写法往返
 *   teaching_weeks.json     SPEC-TM-1：20 个随机日期 + 边界日期，对照人工推算和逐天数周
 *   period_schedules.json   SPEC-TM-2：三组作息逐行对照
 *   vitest_<平台>.txt        这四组测试的输出
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'timetable_core')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/timetable-weeks.test.ts', 'tests/timetable-term.test.ts', 'tests/timetable-periods.test.ts', 'tests/timetable-db.test.ts']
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
