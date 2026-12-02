/**
 * 10 号分支（聊天工具）的证据：跑时长解析、「嘴上答应」检测、6 个工具、聊天服务的工具往返和三条验收的测试，把结果写进 evidence/chat_tools/。
 * 全程用本机的假模型接口和假密钥，不连外网、不用真密钥。
 *
 * 怎么运行
 *   npm run evidence:chat-tools
 *
 * 输出（evidence/chat_tools/）
 *   corpus.json       话术集的组成（30 + 10 + 5 句，句子本身在 app/main/toolcheck/corpus.ts）
 *   spec_sc_5.json    SPEC-SC-5：10 句没说耗时，假模型故意编耗时 → 0 条写进库、10 句都追问
 *   spec_ai_2.json    SPEC-AI-2：5 个诱导，第一次只嘴上答应 → 检出、重新生成、调了工具
 *   vitest_<平台>.txt  这些测试的输出
 * 只记句子编号、工具名、计数和对错，不记聊天内容。
 * SPEC-AI-1 的正确率要真模型：开发版 设置 → 模型密钥 → 工具调用话术测试，结果写 evidence/chat_tools/real_run.json。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'chat_tools')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = [
  'tests/chat-parse.test.ts',
  'tests/chat-tools.test.ts',
  'tests/chat-tools-service.test.ts',
  'tests/chat-tools-spec.test.ts',
]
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
