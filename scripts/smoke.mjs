/**
 * 启动验证：真的把应用启动一遍，逐项检查（共 19 项，清单在 app/main/smoke.ts 开头），然后退出。
 *
 * 怎么运行
 *   npm run smoke          （会先构建）
 *
 * 输入   out/ 里构建好的应用；环境变量 GSD_PYTHON 可以指定 Python
 * 输出   evidence/app_scaffold/smoke_<平台>.json   每项检查的结果
 *        evidence/app_scaffold/smoke_<平台>.png    诊断页截图
 *        （设了 GSD_SMOKE_OUT 就写到那个目录；GSD_SMOKE_SHOTS 列的页另外截图，见 app/main/smoke.ts）
 * 数据库和日志写在临时目录里，不碰正式数据，跑完就删。
 * 全部通过退出码 0，否则 1。检查项的定义在 app/main/smoke.ts。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// 结果放哪：默认 evidence/app_scaffold；设了 GSD_SMOKE_OUT 就放那里（比如 2 号分支放 evidence/timetable_core）
const outDir = process.env.GSD_SMOKE_OUT ? resolve(root, process.env.GSD_SMOKE_OUT) : join(root, 'evidence', 'app_scaffold')
const report = join(outDir, `smoke_${process.platform}.json`)
const userData = mkdtempSync(join(tmpdir(), 'gsd-smoke-'))
// require('electron') 在普通 Node 里返回的是 Electron 可执行文件的路径
const electron = createRequire(import.meta.url)('electron')

rmSync(report, { force: true })

const child = spawn(electron, [root], {
  stdio: 'inherit',
  env: { ...process.env, GSD_SMOKE: '1', GSD_USER_DATA: userData, GSD_SMOKE_OUT: outDir },
})

child.on('exit', (code) => {
  rmSync(userData, { recursive: true, force: true })
  if (!existsSync(report)) {
    console.error(`没有生成结果文件（Electron 退出码 ${code}），应用可能没启动起来`)
    process.exit(1)
  }
  const result = JSON.parse(readFileSync(report, 'utf8'))
  for (const c of result.checks) {
    console.log(`${c.ok ? '通过' : '失败'}  ${c.name.padEnd(10)} ${String(c.ms).padStart(5)} ms  ${JSON.stringify(c.detail)}`)
  }
  console.log(result.ok ? `全部通过 → ${report}` : `有检查没通过 → ${report}`)
  process.exit(result.ok ? 0 : 1)
})
