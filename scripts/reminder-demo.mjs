/**
 * 手动演示（7 号分支）：系统通知。造一个临时数据目录，里面有一个「两小时后截止、还要 10 小时」的作业，
 * 再把构建好的应用用这个目录启动——启动时主进程看一眼提醒，截止风险马上同时发一条系统通知。
 * 应用开着时，提醒条、左边栏的个数、「设置 → 提醒 → 试发一条系统通知」都可以接着点。
 *
 * 怎么运行
 *   npm run build              （先构建；out/ 里已经是最新的就不用）
 *   node scripts/reminder-demo.mjs
 *
 * 不碰正式数据：数据库和日志都在临时目录里，关掉应用后自动删掉。
 * 开发时系统通知署名是「Electron」；第一次弹之前 macOS 可能会先问要不要允许通知。
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const userData = mkdtempSync(join(tmpdir(), 'gsd-reminder-demo-'))

// 和应用一样按编号跑一遍迁移（app/main/db/migrate.ts 的做法）
const db = new DatabaseSync(join(userData, 'gongshengdao.db'))
db.exec('PRAGMA foreign_keys = ON')
const dir = join(root, 'app', 'main', 'db', 'migrations')
const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort()
files.forEach((f, i) => {
  db.exec('BEGIN')
  db.exec(readFileSync(join(dir, f), 'utf8'))
  db.exec(`PRAGMA user_version = ${i + 1}`)
  db.exec('COMMIT')
})

const p = (n) => String(n).padStart(2, '0')
const due = new Date(Date.now() + 2 * 3600_000)
const date = `${due.getFullYear()}-${p(due.getMonth() + 1)}-${p(due.getDate())}`
const time = `${p(due.getHours())}:${p(due.getMinutes())}`
const now = Date.now()
db.prepare(
  `INSERT INTO task (title, kind, deadline_date, deadline_time, estimate_min, remaining_min, splittable, min_seg, max_seg, created_at, updated_at)
   VALUES (?, 'homework', ?, ?, 600, 600, 1, 30, 60, ?, ?)`,
).run('课程设计报告', date, time, now, now)
// 演示时不管现在几点都不算睡觉时段（睡觉时段里截止风险会顺延到起床）
db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('schedule.config', ?, ?)").run(
  JSON.stringify({ dayStart: '00:00', dayEnd: '24:00' }),
  now,
)
db.close()
console.log(`演示数据：作业「课程设计报告」${date} ${time} 截止，还要 600 分钟 → 启动后应弹出「截止风险：课程设计报告」`)

const electron = createRequire(import.meta.url)('electron')
const child = spawn(electron, [root], { stdio: 'inherit', env: { ...process.env, GSD_USER_DATA: userData } })
child.on('exit', (code) => {
  rmSync(userData, { recursive: true, force: true })
  process.exit(code ?? 0)
})
