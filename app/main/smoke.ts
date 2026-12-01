/**
 * 启动验证（npm run smoke）：把 1 号分支的验收标准「能启动；主进程能和 Python 子进程互通」
 * 变成一个可以重复跑、结果机器可读的检查（docs/04_Harness/观测性约定.md 第 1 节）。
 *
 * 检查项
 *   window        主窗口加载完成，页面里的 Vue 应用挂上了
 *   db            数据库迁移到了最新版，设置能写进去再读出来
 *   ocr_ping      主进程 → Python → 主进程 走通一个来回，中文没乱码
 *   timetable     从页面经 IPC 设学期、存节次（用户学校的 11 节）、录几门课，课程表页画出课程块，今日课程卡列出今天的课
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
import { getSetting, setSetting } from './db/settings'
import type { EventBus } from './events'
import type { Logger } from './log/logger'
import type { OcrBridge } from './ocr-bridge'

const TOTAL_TIMEOUT_MS = 40_000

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
  const { win, db, bus, ocr, log } = ctx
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
    const shots = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').filter((r) => /^\/[a-z/-]*$/.test(r) && r !== '/timetable')
    for (const route of shots) {
      await win.webContents.executeJavaScript(`location.hash = '#${route}'`, true)
      // 等换页过渡和卡片进场的动画走完
      await sleep(1200)
      const name = route === '/' ? 'home' : route.slice(1).replaceAll('/', '_')
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
  } catch (e) {
    log.warn('smoke', '截图没截成', { reason: e instanceof Error ? e.message : String(e) })
  }

  finish()
}
