/**
 * 11 号分支（记忆与主动消息）的证据：跑记忆的纯逻辑、记忆服务、主动消息、人设切换和 SPEC-AI-3 的测试，把结果写进 evidence/memory/。
 * 全程用本机的假模型接口和假密钥，不连外网、不用真密钥。
 *
 * 怎么运行
 *   npm run evidence:memory
 *
 * 输出（evidence/memory/）
 *   spec_ai_3.json           SPEC-AI-3：3 件带日期的计划到期各跟进 1 次、删除后 0 次跟进 / 0 次提及；
 *                            另有「不删除」的对照（检查本身能报出提及）
 *   embed_calibration.json   合并阈值标定（真 bge-small-zh，要 .venv 和模型文件；没有就跳过、不写）
 *   vitest_<平台>.txt         这些测试的输出
 * 只记计划编号、日期、计数、分数和对错，不记聊天内容和记忆内容。
 * 真模型的跑法：开发版 设置 → 人物 → 记忆测试（用户在场），结果写 evidence/memory/real_run.json。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'memory')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = [
  'tests/memory-logic.test.ts',
  'tests/memory-service.test.ts',
  'tests/proactive.test.ts',
  'tests/persona.test.ts',
  'tests/memory-spec.test.ts',
]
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
