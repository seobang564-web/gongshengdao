/**
 * 6 号分支（临时活动与重排确认）的证据：跑重排确认的两组测试，把结果写进 evidence/reschedule_confirm/。
 *
 * 怎么运行
 *   npm run evidence:reschedule
 *
 * 输出（evidence/reschedule_confirm/）
 *   spec_sc_6.json       SPEC-SC-6：3 个插入场景（开题 4.6 班会固定用例、明天的活动跨天压到两类任务、晚自习挤到放不下）
 *                        + 暂不调整后重新安排、调课冲突（补课、撤销停课）、每日必做减量；每步的原安排、三行卡片、确认后的安排、校验结果
 *   vitest_<平台>.txt     两组测试的输出（纯逻辑与库层、主进程服务）
 * 截图和 smoke_<平台>.json 由 GSD_SMOKE_OUT=evidence/reschedule_confirm GSD_SMOKE_SHOTS=/todo npm run smoke 生成（见 evidence/README.md）。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'reschedule_confirm')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/reschedule-diff.test.ts', 'tests/reschedule-service.test.ts']
const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=verbose', ...files], {
  cwd: root,
  env: { ...process.env, GSD_EVIDENCE_DIR: outDir, NO_COLOR: '1', FORCE_COLOR: '0' },
  encoding: 'utf8',
})
const output = (r.stdout ?? '') + (r.stderr ?? '')
process.stdout.write(output)
// 去掉每次都不一样的耗时和时间戳、本机的绝对路径（仓库是公开的）
const stable = output
  .replaceAll(root, '<仓库>')
  .replace(/^\s*(Start at|Duration).*$/gm, '')
  .replace(/ \d+ms$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
writeFileSync(join(outDir, `vitest_${process.platform}.txt`), stable.trim() + '\n', 'utf8')
console.log(r.status === 0 ? `全部通过 → ${outDir}` : `有测试没通过 → ${outDir}`)
process.exit(r.status ?? 1)
