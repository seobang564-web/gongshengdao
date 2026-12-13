/**
 * 12 号分支（桌面窗口）的证据：跑桌面层的纯逻辑、嵌入流程（假 Win32）、真机窗口树夹具、视频资源和看门狗的测试，
 * 输出写进 evidence/desktop_window/vitest_<平台>.txt。
 *
 * 怎么运行
 *   npm run evidence:desktop
 *
 * Windows 实机部分不在这里跑：用测试包里的验证工具（scripts/pack-win.mjs 打包，1-desktop-probe.bat / 3-retest-explorer.bat），
 * 结果整理成 evidence/desktop_window/windows_*.json（见 evidence/README.md）。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'desktop_window')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/desktop-logic.test.ts', 'tests/desktop-embed.test.ts']
const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=verbose', ...files], {
  cwd: root,
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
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
