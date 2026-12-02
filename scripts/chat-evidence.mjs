/**
 * 9 号分支（聊天）的证据：跑模型调用层、密钥、上下文、聊天服务、课表 AI 核验和两条验收的测试，把结果写进 evidence/chat/。
 * 全程用本机的假模型接口和假密钥，不连外网、不用真密钥。
 *
 * 怎么运行
 *   npm run evidence:chat
 *
 * 输出（evidence/chat/）
 *   spec_0_3_chat.json    SPEC-0-3：60 轮历史后再聊，每个请求带了几轮、多少字、有没有图片；摘要请求只带刚挤出去的几轮
 *   spec_0_3_import.json  SPEC-0-3 / TT-7：AI 核验关着时导入课表的请求数（0），同意后（1 个请求、1 张图）
 *   spec_ai_5.json        SPEC-AI-5：主模型不响应（10 秒）/ 出错 / 两家都不可用的切换时间线，以及这时日程照常
 *   snapshot_sizes.json   日程快照的字数（开题 4.3 的周四）
 *   vitest_<平台>.txt      这些测试的输出
 * 只记计数、字数、耗时和对错，不记聊天内容、图片和密钥。
 * 50 次首字耗时（SPEC-AI-4）要真密钥，在应用里跑：设置 → 模型密钥 → 首字耗时测试（开发版），结果写 evidence/chat/latency.json。
 * 截图和 smoke_<平台>.json 由 GSD_SMOKE_OUT=evidence/chat GSD_SMOKE_SHOTS=/chat npm run smoke 生成（见 evidence/README.md）。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'chat')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = [
  'tests/llm-sse.test.ts',
  'tests/llm-client.test.ts',
  'tests/llm-keys.test.ts',
  'tests/llm-latency.test.ts',
  'tests/chat-context.test.ts',
  'tests/chat-service.test.ts',
  'tests/chat-spec.test.ts',
  'tests/import-vlm.test.ts',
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
