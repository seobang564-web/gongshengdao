/**
 * 1-verify.bat：在 Windows 上把 1–14 号的自动化测试补跑一遍（15 号分支「所有分支在 Windows 上补跑 npm test 和 npm run smoke」）。
 *   typecheck → npm test（全部 Vitest）→ Python 单元测试 → npm run smoke（会开一个窗口，跑完自己关）→ 各分支的 evidence:*
 * 不连外网：聊天用本机假接口；视频按默认目录 D:\gsd_*\output\video 找（smoke 的 player 一项没视频就跳过）。
 * 一步没过照样往下跑。结果：results\verify_summary.json、每步的 .log；evidence:* 的输出在 evidence\<分支>\*_win32.*、
 * smoke 的在 results\smoke\。全程约 15–25 分钟，跑的时候别动鼠标点 smoke 的窗口。
 */
import { ROOT, RESULTS, VENV_PY, q, run, writeSummary } from './lib.mjs'
import { join } from 'node:path'

const steps = []
steps.push(await run('typecheck', 'npm run typecheck', { timeoutMin: 10 }))
steps.push(await run('vitest', 'npx vitest run --reporter=verbose', { timeoutMin: 30 }))
steps.push(await run('python_unittest', `${q(VENV_PY)} -m unittest discover -s services/ocr/tests -v`, { cwd: ROOT, timeoutMin: 15 }))
steps.push(await run('smoke', 'npm run smoke', { env: { GSD_SMOKE_OUT: join(RESULTS, 'smoke') }, timeoutMin: 15 }))

const EVIDENCE = ['timetable', 'override', 'scheduler', 'todo', 'reschedule', 'reminders', 'import', 'chat', 'chat-tools', 'memory', 'desktop', 'player', 'dayflow']
for (const e of EVIDENCE) steps.push(await run(`evidence_${e}`, `npm run evidence:${e}`, { timeoutMin: 20 }))

const ok = writeSummary('verify', steps)
console.log(ok ? '\n全部通过。下一步：双击 2-build.bat' : '\n有没通过的，接着跑 2-build.bat 也行；最后 3-collect.bat 把结果发回来')
process.exitCode = ok ? 0 : 1
