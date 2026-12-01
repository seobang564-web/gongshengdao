/**
 * 5 号分支（今日待办）的证据：跑待办的三组测试，把结果写进 evidence/todo/。
 *
 * 怎么运行
 *   npm run evidence:todo
 *
 * 输出（evidence/todo/）
 *   todo_flow.json       开题 4.5 / 4.7 全流程逐步记录：录入 → 两段 → 等待反馈 → 勾选扣时 → 写完了吗 → 还有剩余回队列 → 写完了
 *   spec_0_4.json        SPEC-0-4：网络入口全部堵死时走一遍查看课表、录入、勾选、写完了、改作息，网络调用 0 次；静态检查过的文件
 *   vitest_<平台>.txt     三组测试的输出（纯逻辑、主进程逻辑、断网）
 * 截图和 smoke_<平台>.json 由 GSD_SMOKE_OUT=evidence/todo npm run smoke 生成（见 evidence/README.md）。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'todo')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/todo-state.test.ts', 'tests/todo-service.test.ts', 'tests/todo-offline.test.ts']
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
