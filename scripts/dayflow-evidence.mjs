/**
 * 14 号分支（一天的场景串联、桌面卡片、浮层、气泡）的证据。
 *
 * 怎么运行
 *   npm run evidence:dayflow              跑日程状态、场景串联（含 1 万步长跑）、DayFlowService、桌面纯逻辑、播放器的测试，
 *                                         写 evidence/day_flow/vitest_<平台>.txt、day_timeline.json、flow_scenarios.json、flow_soak.json
 *   npm run evidence:dayflow -- --real    另外构建应用、用这台电脑上的真视频按原速跑一遍自动验收（13 号的 15 步 + 14 号「一天」8 步，
 *                                         约 11 分钟，会开一个普通窗口模式的桌面窗口，别挡住它），写 evidence/day_flow/acceptance_<平台>.json
 * 视频目录按 设置 → 资源目录 / GSD_MEDIA_DIR / 默认位置找；数据库和日志用临时目录。
 * 全部通过退出码 0，否则 1。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'evidence', 'day_flow')
mkdirSync(outDir, { recursive: true })

const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const files = ['tests/dayflow-state.test.ts', 'tests/dayflow-flow.test.ts', 'tests/dayflow-service.test.ts', 'tests/desktop-logic.test.ts', 'tests/desktop-bubble.test.ts', 'tests/player-logic.test.ts', 'tests/player-service.test.ts']
const r = spawnSync(process.execPath, [vitest, 'run', '--reporter=verbose', ...files], {
  cwd: root,
  env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', GSD_EVIDENCE_DIR: outDir },
  encoding: 'utf8',
})
const output = (r.stdout ?? '') + (r.stderr ?? '')
process.stdout.write(output)
const stable = output
  .replaceAll(root, '<仓库>')
  .replace(/^\s*(Start at|Duration).*$/gm, '')
  .replace(/ \d+ms$/gm, '')
  .replace(/\n{3,}/g, '\n\n')
writeFileSync(join(outDir, `vitest_${process.platform}.txt`), stable.trim() + '\n', 'utf8')
let ok = r.status === 0

if (process.argv.includes('--real')) {
  const build = spawnSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build'], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) process.exit(1)
  const userData = mkdtempSync(join(tmpdir(), 'gsd-dayflow-'))
  const electron = createRequire(import.meta.url)('electron')
  const file = join(outDir, `acceptance_${process.platform}.json`)
  rmSync(file, { force: true })
  const run = spawnSync(electron, [root], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    encoding: 'utf8',
    timeout: 25 * 60_000,
    env: { ...process.env, GSD_USER_DATA: userData, GSD_PLAYER_ACCEPTANCE: outDir, GSD_DESKTOP: 'window', GSD_WATCHDOG: '0' },
  })
  rmSync(userData, { recursive: true, force: true })
  try {
    const res = JSON.parse(readFileSync(file, 'utf8'))
    for (const s of res.steps) console.log(`${s.status === 'pass' ? '通过' : s.status === 'fail' ? '失败' : s.status}  ${s.title}${s.status === 'fail' ? `\n      期望 ${s.expect}\n      实际 ${s.got} ${s.detail}` : ''}`)
    console.log(JSON.stringify(res.summary, null, 1))
    ok = ok && res.summary.failed === 0
  } catch {
    console.error(`没有生成验收结果（Electron 退出码 ${run.status}）`, (run.stdout ?? '').slice(-500))
    ok = false
  }
}
console.log(ok ? `全部通过 → ${outDir}` : `有没通过的 → ${outDir}`)
process.exit(ok ? 0 : 1)
