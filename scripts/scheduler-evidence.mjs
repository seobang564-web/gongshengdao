/**
 * 4 号分支（排程引擎）的证据：跑排程的四组测试，把结果写进 evidence/scheduler/。
 *
 * 怎么运行
 *   npm run evidence:scheduler
 *
 * 输出（evidence/scheduler/）
 *   spec_sc1.json        SPEC-SC-1：开题 4.3 第 8 周周四的空闲时段对拍，带逐段的计算过程
 *   cases.json           固定用例：开题 4.5 按截止优先重算（和开题顺序对比）、4.8 截止风险、分配量、分段、减量、保留块……
 *   property_200.json    SPEC-SC-2/3/4：200 组随机数据的统计（重叠、两次运行差异、打乱顺序差异、分段规则、风险覆盖）和每组摘要
 *   vitest_<平台>.txt     四组测试的输出
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'scheduler')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/schedule-free.test.ts', 'tests/schedule-plan.test.ts', 'tests/schedule-property.test.ts', 'tests/schedule-db.test.ts']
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
