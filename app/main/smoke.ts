/**
 * 启动验证（npm run smoke）：把 1 号分支的验收标准「能启动；主进程能和 Python 子进程互通」
 * 变成一个可以重复跑、结果机器可读的检查（docs/04_Harness/观测性约定.md 第 1 节）。
 *
 * 检查项
 *   window        主窗口加载完成，页面里的 Vue 应用挂上了
 *   db            数据库迁移到了最新版，设置能写进去再读出来
 *   ocr_ping      主进程 → Python → 主进程 走通一个来回，中文没乱码
 *   timetable     从页面经 IPC 设学期、存节次（用户学校的 11 节）、录几门课，课程表页画出课程块，今日课程卡列出今天的课
 *   override      今天停课、改时间、改教室、补课各一条（经 IPC），今天的课对；调课页列出 4 条，周视图和今日课程卡标出来；
 *                 再逐条撤销，今天的课恢复原样（3 号分支，SPEC-TM-3 在真实应用里走一遍）
 *   schedule      在真实的库里（今天的课是 timetable 一项录的）加一个作业和一个每日必做，按今天 07:00 重排：
 *                 空闲时段对、写进库的块和排程结果一致、独立校验器 0 违反，再删掉这两个任务（4 号分支）
 *   todo          今日待办（5 号分支）：在页面里点「添加任务」填表录一个可调整活动 → 待办卡出现这一段 → 点勾选框 →
 *                 页面收到 task_done、弹出「整个写完了吗」→ 点「写完了」→ 任务完成；全程只走本机 IPC。
 *                 为了任何时刻跑都有空档，先把作息窗口临时放宽到全天（跑完恢复）；最后留几条示例任务给截图用
 *   event         主进程发的事件，页面收到了（走 preload 的 onEvent）
 *   log           日志文件写出来了
 *
 * 输出（目录由环境变量 GSD_SMOKE_OUT 指定，scripts/smoke.mjs 会设好）
 *   smoke_<平台>.json   每一项的结果和耗时
 *   smoke_<平台>.png    诊断页截图
 *   smoke_<平台>_<页>.png   环境变量 GSD_SMOKE_SHOTS 里列的其他页（逗号分隔的路由，如 /,/todo,/settings/appearance），
 *                           看界面改动用；不设就不截。文件名里 / 换成 _，首页叫 home
 * 全部通过退出码 0，否则 1。
 */
import { app, type BrowserWindow } from 'electron'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ScheduleStateEvent } from '@shared/events'
import type { Db } from './db'
import { MIGRATIONS } from './db'
import { buildPlanInput, deleteTask, listBlocks, listTasks, replan, saveTask, toNow } from './db/schedule'
import { getSetting, setSetting } from './db/settings'
import { checkPlan, spanText } from '@shared/schedule'
import { addDays, todayOf } from '@shared/timetable'
import type { EventBus } from './events'
import type { Logger } from './log/logger'
import type { OcrBridge } from './ocr-bridge'
import type { TodoService } from './todo'

const TOTAL_TIMEOUT_MS = 60_000

interface Check {
  name: string
  ok: boolean
  ms: number
  detail: unknown
}

export interface SmokeContext {
  win: BrowserWindow
  db: Db
  bus: EventBus
  ocr: OcrBridge
  log: Logger
  todo: TodoService
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 每 100 毫秒在页面里求一次值，直到结果为真或超时 */
async function waitInPage(win: BrowserWindow, expr: string, timeoutMs: number): Promise<unknown> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v: unknown = await win.webContents.executeJavaScript(expr, true)
    if (v) return v
    if (Date.now() > deadline) throw new Error(`等了 ${timeoutMs} 毫秒，页面里 ${expr} 还是不成立`)
    await sleep(100)
  }
}

export async function runSmoke(ctx: SmokeContext): Promise<void> {
  const { win, db, bus, ocr, log, todo } = ctx
  const outDir = process.env.GSD_SMOKE_OUT || app.getPath('userData')
  const tag = process.platform
  const checks: Check[] = []

  async function check(name: string, fn: () => Promise<unknown>) {
    const t0 = performance.now()
    try {
      const detail = await fn()
      checks.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail })
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      checks.push({ name, ok: false, ms: Math.round(performance.now() - t0), detail })
      log.error('smoke', `检查没通过：${name}`, { reason: detail })
    }
  }

  const killer = setTimeout(() => {
    log.error('smoke', '整体超时')
    finish(true)
  }, TOTAL_TIMEOUT_MS)

  function finish(timedOut = false) {
    clearTimeout(killer)
    const ok = !timedOut && checks.length > 0 && checks.every((c) => c.ok)
    const report = {
      ok,
      timedOut,
      at: new Date().toISOString(),
      app: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
      checks,
    }
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, `smoke_${tag}.json`), JSON.stringify(report, null, 2) + '\n', 'utf8')
    log.info('smoke', ok ? 'SMOKE_PASS' : 'SMOKE_FAIL', { checks: checks.length })
    console.log(ok ? 'SMOKE_PASS' : 'SMOKE_FAIL')
    // 走正常退出流程（会停识别服务、关数据库）；退出码留给 scripts/smoke.mjs 从 JSON 里判断
    app.quit()
  }

  await check('window', async () => {
    if (win.webContents.isLoading()) {
      await new Promise<void>((resolve, reject) => {
        win.webContents.once('did-finish-load', () => resolve())
        win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error(`页面加载失败 ${code} ${desc}`)))
      })
    }
    await waitInPage(win, `!!document.querySelector('[data-smoke="app"]')`, 10_000)
    return { title: win.getTitle(), url: win.webContents.getURL().replace(/^.*\/out\//, 'out/') }
  })

  await check('db', async () => {
    const version = db.version()
    if (version !== MIGRATIONS.length) throw new Error(`数据库版本 ${version}，应为 ${MIGRATIONS.length}`)
    const value = { n: 42, s: '中文' }
    setSetting(db, 'smoke.probe', value)
    const back = getSetting(db, 'smoke.probe')
    if (JSON.stringify(back) !== JSON.stringify(value)) throw new Error('设置写进去再读出来不一样')
    return { version, migrations: MIGRATIONS.map((m) => m.name) }
  })

  await check('ocr_ping', async () => {
    await ocr.start()
    const echo = '你好，伊蕾娜'
    const t0 = performance.now()
    const r = await ocr.request<{ pong: boolean; echo: string }>('ping', { echo }, 5_000)
    const roundTripMs = Math.round((performance.now() - t0) * 10) / 10
    if (r.pong !== true || r.echo !== echo) throw new Error(`回来的内容不对：${JSON.stringify(r)}`)
    const s = ocr.status()
    return { roundTripMs, service: s.version, python: s.python, restarts: s.restarts }
  })

  // 要在 event 之前：event 会切到诊断页，后面的截图要等诊断页的 ping 结果
  await check('timetable', async () => {
    // 在页面里跑：走一遍 preload → IPC → 数据库 的真实路径。今天的星期几放三门课，今日课程卡才有东西
    const seeded = await win.webContents.executeJavaScript(
      `(async () => {
        const p = (n) => String(n).padStart(2, '0')
        const d = new Date()
        const today = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        const wd = d.getDay() || 7
        const other = (wd % 5) + 1
        const rule = { count: 11, firstStart: '08:30', length: 45, shortBreak: 10, longBreak: 20, p5Start: '14:00', p9Start: '19:00' }
        const rows = [['08:30','09:15'],['09:25','10:10'],['10:30','11:15'],['11:25','12:10'],['14:00','14:45'],['14:55','15:40'],
          ['16:00','16:45'],['16:55','17:40'],['19:00','19:45'],['19:55','20:40'],['20:50','21:35']]
          .map(([start, end], i) => ({ period: i + 1, start, end }))
        const monday = await window.gsd.invoke('term:set', { date: today, week: 8 })
        await window.gsd.invoke('periods:set', { rule, rows })
        const s = (weekday, a, b, weeksText, room) => ({ weekday, startPeriod: a, endPeriod: b, weeksText, room })
        const list = [
          { name: '高等数学', teacher: '王老师', slots: [s(wd, 1, 2, '1-16周', 'A203'), s(other, 3, 4, '1-16周', 'A203')] },
          { name: '计算机网络', teacher: '李老师', slots: [s(wd, 3, 4, '2-16周(双)', 'B305')] },
          { name: '大学物理实验', teacher: '', slots: [s(wd, 5, 6, '1-8,10-16周', '实验楼402')] },
          { name: '线性代数', teacher: '', slots: [s(wd, 5, 6, '1-15周(单)', 'C101'), s(other, 1, 2, '1-16周', 'C101')] },
          { name: '数据库原理', teacher: '', slots: [s(other, 5, 7, '1-12周', '信息楼301')] },
          { name: '形势与政策', teacher: '', slots: [s(other, 9, 11, '第8周', 'D501')] },
        ]
        for (const c of list) await window.gsd.invoke('timetable:saveCourse', c)
        const day = await window.gsd.invoke('timetable:day', today)
        location.hash = '#/timetable'
        return { today, week1Monday: monday, courses: list.length, todayCourses: day.courses.map((c) => c.start + '-' + c.end + ' ' + c.name) }
      })()`,
      true,
    )
    // 本周第 8 周（双周）：线性代数是单周不画，其余 6 个时段都画出来
    const shown = await waitInPage(
      win,
      `(() => { const n = document.querySelectorAll('[data-smoke="course-block"]').length; return n >= 6 ? n : 0 })()`,
      5_000,
    )
    const todayCard = await waitInPage(
      win,
      `(() => { const n = document.querySelectorAll('[data-smoke="today-course"]').length; return n >= 3 ? n : 0 })()`,
      5_000,
    )
    const expectToday = ['08:30-10:10 高等数学', '10:30-12:10 计算机网络', '14:00-15:40 大学物理实验']
    if (JSON.stringify(seeded.todayCourses) !== JSON.stringify(expectToday)) {
      throw new Error(`今天的课不对：${JSON.stringify(seeded.todayCourses)}`)
    }
    if ((process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/timetable')) {
      // 顺手截一张录入弹窗：点第一个课程块
      await sleep(900)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_timetable.png`), (await win.webContents.capturePage()).toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="course-block"]').click()`, true)
      await sleep(700)
      writeFileSync(join(outDir, `smoke_${tag}_timetable_editor.png`), (await win.webContents.capturePage()).toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('dialog[open]')?.close()`, true)
    }
    return { ...seeded, blocks: shown, todayCard }
  })

  await check('override', async () => {
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/settings/override')
    const added = await win.webContents.executeJavaScript(
      `(async () => {
        const p = (n) => String(n).padStart(2, '0')
        const d = new Date()
        const today = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        const t = await window.gsd.invoke('timetable:get')
        const wd = d.getDay() || 7
        const slotOf = (name) => t.courses.find((c) => c.name === name).slots.find((s) => s.weekday === wd).id
        const courseOf = (name) => t.courses.find((c) => c.name === name).id
        const line = (c) => c.start + '-' + c.end + ' ' + c.name + ' ' + c.room
        const before = await window.gsd.invoke('timetable:day', today)
        const inputs = [
          { action: 'cancel', date: today, slotId: slotOf('大学物理实验'), note: '老师出差' },
          { action: 'move', date: today, slotId: slotOf('高等数学'), newDate: today, newStart: 7, newEnd: 8, newRoom: 'B201' },
          { action: 'room', date: today, slotId: slotOf('计算机网络'), newRoom: 'C305' },
          { action: 'makeup', date: today, courseId: courseOf('线性代数'), newStart: 9, newEnd: 10, newRoom: 'C101' },
        ]
        const ids = []
        for (const input of inputs) ids.push((await window.gsd.invoke('override:add', input)).override.id)
        const after = await window.gsd.invoke('timetable:day', today)
        return {
          today,
          ids,
          before: before.courses.map(line),
          after: after.courses.map(line),
          removed: after.removed.map(line),
        }
      })()`,
      true,
    )
    const expectAfter = ['10:30-12:10 计算机网络 C305', '16:00-17:40 高等数学 B201', '19:00-20:40 线性代数 C101']
    const expectRemoved = ['08:30-10:10 高等数学 A203', '14:00-15:40 大学物理实验 实验楼402']
    if (JSON.stringify(added.after) !== JSON.stringify(expectAfter)) throw new Error(`调课以后今天的课不对：${JSON.stringify(added.after)}`)
    if (JSON.stringify(added.removed) !== JSON.stringify(expectRemoved)) throw new Error(`划掉的课不对：${JSON.stringify(added.removed)}`)

    // 调课页：列出 4 条
    await win.webContents.executeJavaScript(`location.hash = '#/settings/override'`, true)
    const listed = await waitInPage(
      win,
      `(() => { const n = document.querySelectorAll('[data-smoke="override-item"]').length; return n === 4 ? n : 0 })()`,
      5_000,
    )
    if (shoot) {
      await sleep(1200)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_settings_override.png`), (await win.webContents.capturePage()).toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="override-add"]').click()`, true)
      await sleep(700)
      writeFileSync(join(outDir, `smoke_${tag}_override_editor.png`), (await win.webContents.capturePage()).toPNG())
      await win.webContents.executeJavaScript(`document.querySelector('dialog[open]')?.close()`, true)
    }
    // 周视图：停课、调走、改教室、调来、补课各一块；今日课程卡划掉两节
    await win.webContents.executeJavaScript(`location.hash = '#/timetable'`, true)
    const marked = await waitInPage(
      win,
      `(() => {
        const blocks = document.querySelectorAll('[data-smoke="override-block"]').length
        const gone = document.querySelectorAll('[data-smoke="today-gone"]').length
        return blocks >= 5 && gone === 2 ? { blocks, gone } : null
      })()`,
      5_000,
    )
    if (shoot) {
      await sleep(1000)
      writeFileSync(join(outDir, `smoke_${tag}_timetable_override.png`), (await win.webContents.capturePage()).toPNG())
      // 往下滚，拍到调来的课和补课（第 7–10 节）
      await win.webContents.executeJavaScript(
        `[...document.querySelectorAll('[data-smoke="override-block"]')].at(-1)?.scrollIntoView({ block: 'center' })`,
        true,
      )
      await sleep(500)
      writeFileSync(join(outDir, `smoke_${tag}_timetable_override_lower.png`), (await win.webContents.capturePage()).toPNG())
    }

    // 逐条撤销（不按添加的倒序），每撤一条都回来看今天的课；最后和原来一样
    const undone = await win.webContents.executeJavaScript(
      `(async () => {
        const ids = ${JSON.stringify(added.ids)}
        const line = (c) => c.start + '-' + c.end + ' ' + c.name + ' ' + c.room
        const steps = []
        for (const id of [ids[2], ids[0], ids[3], ids[1]]) {
          const r = await window.gsd.invoke('override:remove', id)
          const day = await window.gsd.invoke('timetable:day', '${added.today}')
          steps.push({ undo: r && r.action, courses: day.courses.length, removed: day.removed.length })
        }
        const day = await window.gsd.invoke('timetable:day', '${added.today}')
        const left = (await window.gsd.invoke('timetable:get')).overrides.length
        return { steps, final: day.courses.map(line), left }
      })()`,
      true,
    )
    if (JSON.stringify(undone.final) !== JSON.stringify(added.before) || undone.left !== 0) {
      throw new Error(`撤销以后没有恢复原样：${JSON.stringify(undone)}`)
    }
    return { after: added.after, removed: added.removed, listed, marked, undo: undone.steps, restored: true }
  })

  await check('schedule', async () => {
    // 今天的课（timetable 一项录的，调课已撤销）：08:30–10:10 高数、10:30–12:10 计网、14:00–15:40 物理实验
    const today = todayOf(new Date())
    const now = { date: today, minute: 7 * 60 }
    const hw = saveTask(db, { title: '实验报告', kind: 'homework', deadline: { date: addDays(today, 1), time: '18:00' }, estimateMin: 120 })
    const daily = saveTask(db, { title: '背单词', kind: 'daily', estimateMin: 25 })
    try {
      const input = buildPlanInput(db, now)
      const result = replan(db, now)
      const report = checkPlan(input, result)
      if (!report.ok) throw new Error(`校验器报了 ${report.violations.length} 条：${report.violations.slice(0, 3).join('；')}`)
      const free = result.free[0].slots.map(spanText)
      const expectFree = ['07:10–07:35', '16:15–17:30', '19:30–23:00']
      if (JSON.stringify(free) !== JSON.stringify(expectFree)) throw new Error(`今天的空闲时段不对：${JSON.stringify(free)}`)
      const line = (b: { taskId: number; date: string; startMin: number; endMin: number }) =>
        `${b.date} ${spanText([b.startMin, b.endMin])} ${b.taskId === hw.id ? '实验报告' : '背单词'}`
      const stored = listBlocks(db).filter((b) => b.taskId === hw.id || b.taskId === daily.id).map(line)
      const planned = result.blocks.map(line)
      if (JSON.stringify(stored) !== JSON.stringify(planned)) throw new Error(`库里的块和排程结果不一致：${JSON.stringify(stored)}`)
      const todayBlocks = planned.filter((x) => x.startsWith(today)).map((x) => x.slice(11))
      const expectToday = ['07:10–07:35 背单词', '16:15–17:15 实验报告', '19:30–20:30 实验报告']
      if (JSON.stringify(todayBlocks) !== JSON.stringify(expectToday)) throw new Error(`今天的安排不对：${JSON.stringify(todayBlocks)}`)
      return { free, today: todayBlocks, blocks: planned.length, risks: result.risks.length, violations: 0 }
    } finally {
      deleteTask(db, hw.id)
      deleteTask(db, daily.id)
    }
  })

  await check('todo', async () => {
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').some((r) => r.startsWith('/todo'))
    const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(700)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    // 作息窗口临时放宽到全天、短空档也能用：深夜跑也有地方排（这一项跑完恢复）
    const original = await js<{ config: Record<string, unknown> }>(`window.gsd.invoke('schedule:get')`)
    await js(`window.gsd.invoke('schedule:setConfig', { dayStart: '00:00', dayEnd: '24:00', minFreeSlot: 5, shortSlot: 5 })`)
    try {
      await js(`(() => {
        window.__smokeEvents = []
        window.gsd.onEvent((e) => window.__smokeEvents.push(e))
        location.hash = '#/todo'
      })()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="todo-add"]')`, 5_000)
      // 点「添加任务」，在表单里填：可调整活动「冒烟·整理笔记」20 分钟
      await js(`document.querySelector('[data-smoke="todo-add"]').click()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="task-editor"][open]')`, 3_000)
      await js(`(() => {
        const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })) }
        document.querySelector('input[name="kind"][value="flexible"]').click()
        set('[data-smoke="task-title"]', '冒烟·整理笔记')
        set('[data-smoke="task-estimate"]', '20')
      })()`)
      await shot('todo_editor')
      await js(`document.querySelector('[data-smoke="task-save"]').click()`)
      const row = await waitInPage(
        win,
        `(() => [...document.querySelectorAll('[data-smoke="todo-row"]')].map((r) => r.innerText.replace(/\\s+/g, ' ').trim()).find((t) => t.includes('冒烟·整理笔记')) ?? '')()`,
        5_000,
      )
      await shot('todo_card')
      // 勾掉这一段：剩余扣到 0，应该弹「整个写完了吗」，页面收到 task_done
      await js(`[...document.querySelectorAll('[data-smoke="todo-row"]')].find((r) => r.textContent.includes('冒烟·整理笔记')).querySelector('input[type="checkbox"]').click()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="finish-dialog"][open]')`, 5_000)
      const event = await waitInPage(
        win,
        `(() => { const e = window.__smokeEvents.find((x) => x.type === 'task_done' && x.title === '冒烟·整理笔记'); return e ? JSON.stringify(e) : '' })()`,
        3_000,
      )
      await shot('todo_finish')
      await js(`document.querySelector('[data-smoke="finish-dialog"] button[type="submit"]').click()`)
      await waitInPage(win, `!document.querySelector('[data-smoke="finish-dialog"]')`, 3_000)
      const tasks = await js<{ task: { id: number; title: string; status: string; remainingMin: number } }[]>(`window.gsd.invoke('todo:tasks')`)
      const mine = tasks.find((t) => t.task.title === '冒烟·整理笔记')
      if (!mine || mine.task.status !== 'done' || mine.task.remainingMin !== 0) throw new Error(`任务没有标成完成：${JSON.stringify(mine)}`)
      await js(`window.gsd.invoke('todo:deleteTask', ${mine.task.id})`)
      const parsed = JSON.parse(String(event)) as { type: string; taskId: number; source: string }
      return { row, event: { type: parsed.type, source: parsed.source }, finished: mine.task.status }
    } finally {
      await js(`window.gsd.invoke('schedule:setConfig', ${JSON.stringify(original.config)})`)
      // 留几条示例任务给后面的截图（开题 4.5 的实验报告、背单词、考研复习）；临时库，跑完就删
      if (shoot) {
        await js(`(async () => {
          const p = (n) => String(n).padStart(2, '0')
          const d = new Date(Date.now() + 86400000)
          const tomorrow = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
          await window.gsd.invoke('todo:saveTask', { title: '实验报告', kind: 'homework', deadline: { date: tomorrow, time: '18:00' }, estimateMin: 120 })
          await window.gsd.invoke('todo:saveTask', { title: '背单词', kind: 'daily', estimateMin: 25, preferred: 'morning' })
          await window.gsd.invoke('todo:saveTask', { title: '考研复习', kind: 'flexible', estimateMin: 60 })
        })()`)
        // 截图里要能看到「等待反馈」：给考研复习补一段半小时前就结束、还没勾的块（演示数据，只在临时库里）
        const { date, minute } = toNow(new Date())
        const review = listTasks(db).find((t) => t.title === '考研复习')
        if (review && minute >= 60) {
          db.run(
            "INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, ?, ?, 'planned', ?)",
            review.id,
            date,
            minute - 60,
            minute - 30,
            Date.now(),
          )
          todo.replan('smoke_demo') // 这段算已安排，放不下的分钟数跟着更新
        }
      }
    }
  })

  await check('event', async () => {
    await win.webContents.executeJavaScript(`location.hash = '#/settings/diag'`, true)
    await waitInPage(win, `!!document.querySelector('[data-smoke="last-event"]')`, 5_000)
    const event: ScheduleStateEvent = { type: 'schedule_state', state: 'study', since: Date.now(), until: null }
    bus.emit(event)
    const seen = await waitInPage(
      win,
      `(() => { const t = document.querySelector('[data-smoke="last-event"]')?.textContent ?? ''; return t.includes('schedule_state') ? t.trim() : '' })()`,
      5_000,
    )
    return { sent: event.type, pageShows: seen }
  })

  await check('log', async () => {
    const file = log.currentFile()
    if (!existsSync(file)) throw new Error(`日志文件不存在：${file}`)
    return { file: file.replace(app.getPath('userData'), '<数据目录>') }
  })

  // 等诊断页把 ping 结果画出来再截图
  try {
    await waitInPage(win, `!!document.querySelector('[data-smoke="ping-done"]')`, 8_000)
    // 等卡片进场的动画走完
    await sleep(1200)
    const image = await win.webContents.capturePage()
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, `smoke_${tag}.png`), image.toPNG())
    const shots = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').filter((r) => /^\/[a-z/-]*$/.test(r) && r !== '/timetable' && r !== '/settings/override')
    for (const route of shots) {
      await win.webContents.executeJavaScript(`location.hash = '#${route}'`, true)
      // 等换页过渡和卡片进场的动画走完
      await sleep(1200)
      const name = route === '/' ? 'home' : route.slice(1).replaceAll('/', '_')
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
      // 一屏放不下的页：再滚到底截一张
      const scrolled = await win.webContents.executeJavaScript(
        `(() => { const m = document.querySelector('main'); if (!m || m.scrollHeight <= m.clientHeight + 40) return false; m.scrollTop = m.scrollHeight; return true })()`,
        true,
      )
      if (scrolled) {
        await sleep(500)
        writeFileSync(join(outDir, `smoke_${tag}_${name}_bottom.png`), (await win.webContents.capturePage()).toPNG())
      }
    }
  } catch (e) {
    log.warn('smoke', '截图没截成', { reason: e instanceof Error ? e.message : String(e) })
  }

  finish()
}
