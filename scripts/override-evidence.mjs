/**
 * 3 号分支（调课覆盖）的证据：跑调课的三组测试，把逐步结果写进 evidence/course_override/。
 *
 * 怎么运行
 *   npm run evidence:override
 *
 * 输出（evidence/course_override/）
 *   spec_tm3.json       SPEC-TM-3：停课、改时间、改教室、补课各 1 次，再逐条撤销；每一步的期望、实际、原课表有没有变
 *   vitest_<平台>.txt    三组测试（叠加规则、数据库层、SPEC-TM-3）的输出
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'course_override')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/override-apply.test.ts', 'tests/override-db.test.ts', 'tests/spec-tm-3.test.ts']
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
