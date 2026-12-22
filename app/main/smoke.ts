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
 *   reschedule    重排确认（6 号分支）：录一个作业 → 在页面里点「添加临时活动」填一个压在它第一段上的活动 → 弹出三行卡片，
 *                 这时库里没有这个活动、作业没动 → 点「确认调整」→ 活动写进库、作业挪到活动之后。调课一项也改成走方案 → 确认
 *   reminders     提醒（7 号分支）：造一段 15 分钟前结束、还没勾的阶段和一个截止前排不完的作业 → 主进程 tick →
 *                 页面收到 reminder / deadline_risk 事件，今日待办顶上的提醒条出现「问进度」「截止风险」→ 点「知道了」、
 *                 「暂停到明早」→ 两条消失，库里记下已读和暂停时刻；再 tick 不重复发（这一项把系统通知关掉，免得弹到桌面上）
 *   import        课表导入（8 号分支）：在导入页「粘贴」一张合成的无边框课表（tests/fixtures/timetable-import/borderless.png）→
 *                 识别服务切格 + OCR → 核对页出现原图和网格；有标黄 / 提示没点「知道了」时「保存进课表」不可用（SPEC-TT-5）→
 *                 点「知道了」、逐条确认（确认不了的删掉）→ 保存按钮变可用 → 保存（替换）→ 课程表里是导入的课。
 *                 识别依赖没装（没有 .venv）时：页面显示「没能识别」、课表照常（SPEC-0-4），这一项记为跳过
 *   chat          聊天（9 号分支）：模型地址换成本机的假接口（假密钥，不连外网）→ 在聊天面板里打字发送 → 气泡一段段长出来（流式）→
 *                 库里存了一问一答，请求里有人设和今天的日程、没有图片；主模型出错 → 通义千问接上、气泡下写「通义千问回的」；
 *                 两家都出错 → 固定离线回复，这时今日待办照常能读（SPEC-AI-5）；刷新页面记录还在
 *   chat_tools    聊天工具（10 号分支）：假接口让模型调 add_task → 聊天里出结果卡片、库里有这个任务 → 点「撤销」→ 删掉；
 *                 再让模型调一个压在已有阶段上的 add_event → 待确认卡片、库里还没有活动 → 点「确认调整」→ 活动写进库、阶段挪开
 *   memory        记忆与人物（11 号分支）：聊天面板切到 Alice 老师发一句（请求里是老师的人设卡、记录记在老师名下）→ 切回伊蕾娜、
 *                 记录各是各的；拨掉今天的问候记录 → 主动消息 tick → 人物先开口的问候气泡出现（睡觉时段跳过这一步）；
 *                 假模型整理出一条记忆 → 设置 → 人物显示「记得 1 件事」→ 点「删除全部记忆」→ 记忆和聊天记录清空、聊天面板只剩开场白
 *   desktop       桌面窗口（12 号分支）：以普通窗口模式（不管电池）真的开一个桌面窗口（#/desktop）→ 右上角今日待办卡列出临时录的一段 →
 *                 主进程按卡片里勾选框的坐标推「合成鼠标」事件（移入、按下、抬起，和壁纸层鼠标转发兜底方式同一条路）→
 *                 页面合成点击勾上这一段 → 总线上收到 task_done → 关掉桌面窗口。真的嵌进壁纸层只能在 Windows 上由验证工具测
 *   player        播放器（13 号分支）：有岛屿视频时，再开一个桌面窗口 → 页面报 started（冷启动的待机片段）→ 2 倍速、强制早上 →
 *                 假 task_done → 依次播 B3_cheer、A1_idle → 窗口改成 1000×800（不是 16:9）→ 人物层矩形 = 清单里的 x / y / w / h
 *                 按 cover 换算（误差 ≤ 1 px）→ 背景每秒有帧。没有视频时跳过
 *   home          首页的岛屿画面（12-22）：有岛屿视频时打开首页 → 两个视频按原速往前走、不往回跳、互相差不超过 2 帧 →
 *                 藏起主窗口就停 → 显示回来从停下的地方接着播 → 转过一圈还同步。player 一项只看桌面窗口，管不到这里
 *   dayflow       一天的流程（14 号分支）：强制日程为「睡觉」→ 桌面卡片换成晚安卡；卡片换到左下角；「整个写完了吗」和点人物的
 *                 输入条弹在浮层窗口里；假的聊天流显示在人物头顶的气泡里
 *   release       首次启动向导（15 号分支）：自动跑的模式下不自动弹 → 手动打开 #/welcome 一步步点「下一步」走完 6 步 → 点「完成」→
 *                 库里记下走完；诊断页「导出验收记录」（选「断网」）→ 文件里只有计数，没有前面录的课程名、任务名、密钥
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
import { app, session, type BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ScheduleStateEvent } from '@shared/events'
import type { Db } from './db'
import { MIGRATIONS } from './db'
import { buildPlanInput, deleteTask, listBlocks, listEvents, listTasks, removeEvent, replan, saveTask, toNow } from './db/schedule'
import { getSetting, setSetting } from './db/settings'
import { checkPlan, spanText } from '@shared/schedule'
import { addDays, todayOf } from '@shared/timetable'
import type { EventBus } from './events'
import type { Logger } from './log/logger'
import type { OcrBridge } from './ocr-bridge'
import type { ReminderService } from './reminders'
import type { RescheduleService } from './reschedule'
import type { TodoService } from './todo'
import type { ImportService } from './timetable-import'
import type { ChatService } from './chat'
import { countMessages } from './db/chat'
import type { MemoryService } from './memory'
import { CARE_STATE_KEY, type ProactiveService } from './proactive'
import { isQuiet, nowOf } from '@shared/reminders'
import { getScheduleConfig } from './db/schedule'
import { FakeOpenAi } from './llm/fake-server'
import { DEFAULT_MODEL_CONFIG, ELAINA, type ModelConfig, type ProviderId } from '@shared/chat'
import { coverFit, type DesktopEvent } from '@shared/desktop'
import type { PlayerService } from './player/service'
import type { MediaLibrary } from './player/media'
import type { DesktopService } from './desktop'
import type { DayFlowService } from './dayflow'
import { CHAT_STREAM_CHANNEL } from '@shared/ipc'
import type { ChatStreamEvent } from '@shared/chat'
import { WIZARD_STEPS } from '@shared/release'

const TOTAL_TIMEOUT_MS = 180_000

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
  reschedule: RescheduleService
  reminders: ReminderService
  importer: ImportService
  chat: ChatService
  memory: MemoryService
  proactive: ProactiveService
  /** 12 号：以普通窗口模式起一个桌面窗口（DesktopService），返回它；stop 关掉 */
  desktop: { start: () => Promise<{ window: BrowserWindow | null; push: (e: DesktopEvent) => void; service: DesktopService }>; stop: () => void }
  /** 14 号：一天的日程状态 */
  dayflow: DayFlowService
  /** 13 号：播放器和视频资源库（smoke 用默认目录，Mac 上是 ~/Desktop/共生岛/视频） */
  player: PlayerService
  library: MediaLibrary
  llmOverride: LlmOverride
  refreshVlm: () => void
  logDir: string
}

/** 启动验证时把模型调用层换到本机假接口（只在 GSD_SMOKE=1 时生效，见 index.ts） */
export interface LlmOverride {
  config: ModelConfig | null
  keys: Partial<Record<ProviderId, string>> | null
}

const clockMinutes = (c: string) => Number(c.slice(0, 2)) * 60 + Number(c.slice(3, 5))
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
    // 拼写检查开着会去下载 Chromium 的字典（SPEC-0-3 只许连两家模型接口；Windows 1754 抓包看到的）
    if (session.defaultSession.isSpellCheckerEnabled()) throw new Error('拼写检查没关，会去下载字典')
    return { title: win.getTitle(), url: win.webContents.getURL().replace(/^.*\/out\//, 'out/'), spellcheck: false }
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
        // 调课走重排确认（6 号分支）：出方案 → 确认（这时还没有任务，没有要挪的段）
        const apply = async (change) => {
          const p = await window.gsd.invoke('reschedule:propose', change)
          const r = await window.gsd.invoke('reschedule:confirm', p.id)
          if (!r.ok) throw new Error('调课没生效：' + r.reason)
          return r.applied
        }
        window.__smokeApply = apply
        const ids = []
        for (const input of inputs) ids.push((await apply({ kind: 'add_override', override: input })).overrideId)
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
          await window.__smokeApply({ kind: 'remove_override', id })
          const day = await window.gsd.invoke('timetable:day', '${added.today}')
          steps.push({ undo: id, courses: day.courses.length, removed: day.removed.length })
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

  await check('reschedule', async () => {
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').some((r) => r.startsWith('/todo'))
    const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(700)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    type Next = { date: string; startMin: number; endMin: number } | null
    const nextOf = async (title: string) =>
      (await js<{ task: { id: number; title: string }; next: Next }[]>(`window.gsd.invoke('todo:tasks')`)).find((t) => t.task.title === title)
    const original = await js<{ config: Record<string, unknown> }>(`window.gsd.invoke('schedule:get')`)
    await js(`window.gsd.invoke('schedule:setConfig', { dayStart: '00:00', dayEnd: '24:00', minFreeSlot: 5, shortSlot: 5 })`)
    let taskId: number | null = null
    let blockerId: number | null = null
    try {
      // 半夜跑（15 号 Windows 补测时发现）：没有课，作业第一段正好从「现在」开始，算「进行中」——已开始的段不参与重排，测不了。
      // 先放一个占住接下来 30 分钟的活动，让第一段落在以后
      {
        const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        const n = toNow(new Date())
        const end = Math.min(1439, n.minute + 30)
        if (end > n.minute + 1) {
          await js(`window.__smokeApply({ kind: 'add_event', event: { title: '冒烟·占位', date: '${n.date}', start: '${hm(n.minute)}', end: '${hm(end)}' } })`)
          blockerId = (await js<{ id: number; title: string }[]>(`window.gsd.invoke('event:list', {})`)).find((x) => x.title === '冒烟·占位')?.id ?? null
        }
      }
      // 一个明天 23:00 截止的作业，排出第一段
      const tomorrow = addDays(todayOf(new Date()), 1)
      taskId = (
        await js<{ id: number }>(
          `window.gsd.invoke('todo:saveTask', { title: '冒烟·复习', kind: 'homework', deadline: { date: '${tomorrow}', time: '23:00' }, estimateMin: 40, splittable: false })`,
        )
      ).id
      const first = (await nextOf('冒烟·复习'))?.next
      if (!first) throw new Error('作业没排出来')
      const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
      const evStart = first.startMin
      const evEnd = Math.min(1439, first.startMin + 20)
      // 在页面里点「添加临时活动」，填一个正好压在这一段上的活动
      await js(`location.hash = '#/todo'`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="event-add"]')`, 5_000)
      await js(`document.querySelector('[data-smoke="event-add"]').click()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="event-editor"][open]')`, 3_000)
      await js(`(() => {
        const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })) }
        set('[data-smoke="event-title"]', '冒烟·班会')
        set('[data-smoke="event-date"]', '${first.date}')
        set('[data-smoke="event-start"]', '${hhmm(evStart)}')
        set('[data-smoke="event-end"]', '${hhmm(evEnd)}')
      })()`)
      await js(`document.querySelector('[data-smoke="event-save"]').click()`)
      // 弹出三行卡片；这时库里还没有这个活动，作业还在原处（确认前日程不变）
      const after = await waitInPage(
        win,
        `(() => { const c = document.querySelector('[data-smoke="reschedule-card"][open]'); return c ? c.querySelector('[data-smoke="reschedule-after"]').innerText.trim() : '' })()`,
        5_000,
      )
      const pendingEvents = await js<{ title: string }[]>(`window.gsd.invoke('event:list', {})`)
      if (pendingEvents.some((x) => x.title === '冒烟·班会')) throw new Error('还没确认，活动就写进库了')
      const still = (await nextOf('冒烟·复习'))?.next
      if (JSON.stringify(still) !== JSON.stringify(first)) throw new Error(`还没确认，作业就挪了：${JSON.stringify(still)}`)
      await shot('reschedule_card')
      // 点「确认调整」：活动写进库，作业挪到活动结束 + 缓冲之后
      await js(`document.querySelector('[data-smoke="reschedule-confirm"]').click()`)
      await waitInPage(win, `!document.querySelector('[data-smoke="reschedule-card"]')`, 5_000)
      const events = await js<{ id: number; title: string; date: string; start: string; end: string }[]>(`window.gsd.invoke('event:list', {})`)
      const ev = events.find((x) => x.title === '冒烟·班会')
      if (!ev) throw new Error('确认以后活动没写进库')
      const moved = (await nextOf('冒烟·复习'))?.next
      if (!moved || (moved.date === first.date && moved.startMin < evEnd)) throw new Error(`确认以后作业没挪开：${JSON.stringify(moved)}`)
      // 收尾：删作业、删活动（没有要挪的段了，直接生效）
      await js(`window.gsd.invoke('todo:deleteTask', ${taskId})`)
      taskId = null
      await js(`window.__smokeApply({ kind: 'remove_event', id: ${ev.id} })`)
      return { card: String(after).split('\n'), first, moved, event: `${ev.date} ${ev.start}–${ev.end}` }
    } finally {
      if (taskId !== null) await js(`window.gsd.invoke('todo:deleteTask', ${taskId})`)
      if (blockerId !== null) await js(`window.__smokeApply({ kind: 'remove_event', id: ${blockerId} })`)
      await js(`window.gsd.invoke('schedule:setConfig', ${JSON.stringify(original.config)})`)
      // 截图用的演示：给示例任务里今天的第一段压一个活动，选「暂不调整」→ 待办卡上标红（临时库，跑完就删）
      if (shoot) {
        const view = await js<{ blocks: { id: number; title: string; startMin: number; endMin: number; status: string }[]; date: string }>(`window.gsd.invoke('todo:today')`)
        const nowMin = toNow(new Date()).minute
        const b = view.blocks.find((x) => x.status === 'planned' && x.startMin > nowMin)
        if (b) {
          const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
          await js(`(async () => {
            const p = await window.gsd.invoke('reschedule:propose', { kind: 'add_event', event: { title: '班会', date: '${view.date}', start: '${hhmm(b.startMin)}', end: '${hhmm(Math.min(1439, b.startMin + 30))}' } })
            await window.gsd.invoke('reschedule:keep', p.id)
          })()`)
        }
      }
    }
  })

  await check('reminders', async () => {
    const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const { reminders } = ctx
    const originalSchedule = await js<{ config: Record<string, unknown> }>(`window.gsd.invoke('schedule:get')`)
    const originalReminders = reminders.config()
    // 全天都不算睡觉时段、短空档也能排；系统通知关掉（只在这一项里）
    await js(`window.gsd.invoke('schedule:setConfig', { dayStart: '00:00', dayEnd: '24:00', minFreeSlot: 5, shortSlot: 5 })`)
    reminders.setConfig({ enabled: true, progressOn: true, riskOn: true, systemNotify: false })
    const created: number[] = []
    try {
      await js(`(() => {
        window.__smokeEvents = []
        window.gsd.onEvent((e) => window.__smokeEvents.push(e))
        location.hash = '#/todo'
      })()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="todo-add"]')`, 5_000)

      // ① 一段 15 分钟前结束、还没勾的阶段（结束 10 分钟后该问进度）
      const flex = saveTask(db, { title: '冒烟·读论文', kind: 'flexible', estimateMin: 20 })
      created.push(flex.id)
      let endMs = Date.now() - 15 * 60_000
      let end = toNow(new Date(endMs))
      if (end.minute < 10) {
        endMs = Date.now() - 25 * 60_000
        end = toNow(new Date(endMs))
      }
      db.run(
        "INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (?, ?, ?, ?, 'planned', ?)",
        flex.id,
        end.date,
        Math.max(0, end.minute - 20),
        end.minute,
        Date.now(),
      )
      // ② 一个一小时后截止、还要 10 小时的作业：一定有截止风险
      const due = new Date(Date.now() + 60 * 60_000)
      const dueNow = toNow(due)
      const hh = String(Math.floor(dueNow.minute / 60)).padStart(2, '0')
      const mm = String(dueNow.minute % 60).padStart(2, '0')
      const hw = await js<{ id: number }>(
        `window.gsd.invoke('todo:saveTask', { title: '冒烟·赶报告', kind: 'homework', deadline: { date: '${dueNow.date}', time: '${hh}:${mm}' }, estimateMin: 600 })`,
      )
      created.push(hw.id)
      todo.replan('smoke_reminders')

      // 只看这一项造的（前面 todo 一项给截图留的演示数据也可能到点）
      const fired = reminders.tick().filter((f) => f.title.startsWith('冒烟·'))
      const kinds = fired.map((f) => f.kind)
      if (!kinds.includes('progress_check') || !kinds.includes('deadline_risk')) throw new Error(`tick 没发出问进度和截止风险：${JSON.stringify(kinds)}`)
      if (fired.some((f) => f.notified)) throw new Error('系统通知关着，不应该发')
      const again = reminders.tick().filter((f) => f.title.startsWith('冒烟·'))
      if (again.length) throw new Error(`再 tick 又发了：${JSON.stringify(again.map((f) => f.kind))}`)

      const events = await waitInPage(
        win,
        // 前面几项也订阅过 onEvent，同一条会收到几次：按 reminderId 去重
        `(() => { const a = window.__smokeEvents.filter((e) => (e.type === 'reminder' || e.type === 'deadline_risk') && e.title.startsWith('冒烟·')).filter((e, i, all) => all.findIndex((x) => x.reminderId === e.reminderId) === i); return a.length >= 2 ? JSON.stringify(a.map((e) => ({ type: e.type, kind: e.kind ?? null, title: e.title, level: e.level ?? null }))) : '' })()`,
        5_000,
      )
      const rowsText = (kind: string) =>
        `[...document.querySelectorAll('[data-smoke="reminder-row"][data-kind="${kind}"]')].filter((r) => r.textContent.includes('冒烟·'))`
      const progressRow = await waitInPage(win, `(() => ${rowsText('progress_check')}.map((r) => r.innerText.replace(/\s+/g, ' ').trim())[0] ?? '')()`, 5_000)
      const riskRow = await waitInPage(win, `(() => ${rowsText('deadline_risk')}.map((r) => r.innerText.replace(/\s+/g, ' ').trim())[0] ?? '')()`, 5_000)
      const badge = await waitInPage(win, `document.querySelector('[data-smoke="reminder-count"]')?.textContent.trim() ?? ''`, 3_000)
      if ((process.env.GSD_SMOKE_SHOTS ?? '').split(',').some((r) => r.startsWith('/todo'))) {
        await sleep(700)
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, `smoke_${tag}_todo_reminders.png`), (await win.webContents.capturePage()).toPNG())
      }

      // 点「知道了」（问进度那条）和「暂停到明早」（截止风险那条）
      await js(`${rowsText('progress_check')}[0].querySelector('[data-smoke="reminder-ack"]').click()`)
      await waitInPage(win, `${rowsText('progress_check')}.length === 0`, 3_000)
      await js(`[...${rowsText('deadline_risk')}[0].querySelectorAll('button')].find((b) => b.textContent.includes('暂停到明早')).click()`)
      await waitInPage(win, `${rowsText('deadline_risk')}.length === 0`, 3_000)

      const acked = db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM reminder WHERE kind = 'progress_check' AND title = '冒烟·读论文' AND acked_at IS NOT NULL",
      )!.n
      const snooze = db.get<{ snooze_until: number | null }>('SELECT snooze_until FROM risk_alert WHERE task_id = ?', hw.id)?.snooze_until ?? null
      if (acked !== 1) throw new Error('「知道了」没记进库')
      if (!snooze || snooze <= Date.now()) throw new Error(`「暂停到明早」没记进库：${snooze}`)
      return {
        fired: kinds,
        events: JSON.parse(String(events)) as unknown,
        progressRow,
        riskRow,
        badge,
        acked,
        snoozedUntil: new Date(snooze).toISOString(),
      }
    } finally {
      for (const id of created) deleteTask(db, id)
      reminders.setConfig(originalReminders)
      await js(`window.gsd.invoke('schedule:setConfig', ${JSON.stringify(originalSchedule.config)})`)
    }
  })

  await check('import', async () => {
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').some((r) => r.startsWith('/timetable/import'))
    const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(800)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    // 15 号：装好的安装版里没有 tests/，Windows 批处理用 GSD_SMOKE_FIXTURES 指到源码里的测试夹具
    const fixture = join(process.env.GSD_SMOKE_FIXTURES ?? join(app.getAppPath(), 'tests', 'fixtures'), 'timetable-import', 'borderless.png')
    const b64 = readFileSync(fixture).toString('base64')
    await js(`location.hash = '#/timetable/import'`)
    await waitInPage(win, `!!document.querySelector('[data-smoke="import-drop"]')`, 5_000)
    await shot('import_pick')
    // 粘贴一张图（和用户 Ctrl+V 一样走 paste 事件 → 图片字节 → 主进程临时目录 → 识别服务）
    await js(`(() => {
      const bin = atob('${b64}')
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], 'paste.png', { type: 'image/png' }))
      window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }))
    })()`)
    const outcome = await waitInPage(
      win,
      `document.querySelector('[data-smoke="import-grid"]') ? 'review' : document.querySelector('[data-smoke="import-error"]') ? 'error' : ''`,
      150_000,
    )
    if (outcome === 'error') {
      const msg = await js<string>(`document.querySelector('[data-smoke="import-error"]').innerText`)
      if (!/依赖|识别服务/.test(msg)) throw new Error(`识别出错：${msg}`)
      const day = await js<{ courses: unknown[] }>(`window.gsd.invoke('timetable:get')`)
      return { skipped: '识别依赖没装，导入页显示了原因；课表照常可读', courses: day.courses.length }
    }
    await shot('import_review')
    const count = () => js<{ total: number; pending: number; disabled: boolean; warnings: boolean }>(`(() => {
      const t = document.querySelector('[data-smoke="import-count"]').innerText
      const m = t.match(/共 (\\d+) 条.*待确认 (\\d+) 条/)
      return { total: Number(m[1]), pending: Number(m[2]), disabled: document.querySelector('[data-smoke="import-save"]').disabled,
               warnings: !!document.querySelector('[data-smoke="import-warnings"]:not(.acked)') }
    })()`)
    const first = await count()
    // 有没处理的标黄或没点「知道了」的提示时，保存按钮必须不可用
    if ((first.pending > 0 || first.warnings) && !first.disabled) throw new Error('还有待确认的，保存按钮却可用')
    if (first.total === 0) throw new Error('一条课都没识别出来')
    // 点「知道了」
    await js(`[...document.querySelectorAll('[data-smoke="import-warnings"] button')].forEach((b) => b.click())`)
    // 逐条处理标黄：选中 → 能确认就确认，确认不了（要改的）就删掉
    let edited = 0
    for (let i = 0; i < 80; i++) {
      const left = await js<boolean>(`(() => {
        const b = document.querySelector('[data-smoke="draft-flag"]')
        if (!b) return false
        b.click()
        return true
      })()`)
      if (!left) break
      await sleep(60)
      if (i === 0) await shot('import_editor')
      await js(`(() => {
        const c = document.querySelector('[data-smoke="draft-confirm"]')
        if (c && !c.disabled) c.click()
        else [...document.querySelectorAll('[data-smoke="draft-editor"] footer button')].find((b) => b.textContent.includes('删除'))?.click()
      })()`)
      edited++
      await sleep(30)
    }
    const ready = await count()
    if (ready.pending !== 0 || ready.disabled) throw new Error(`处理完标黄后还不能保存：${JSON.stringify(ready)}`)
    await js(`document.querySelector('[data-smoke="import-save"]').click()`)
    await waitInPage(win, `(() => { const b = document.querySelector('[data-smoke="import-save-confirm"]'); return b && !b.disabled })()`, 5_000)
    await shot('import_save')
    await js(`document.querySelector('[data-smoke="import-save-confirm"]').click()`)
    await waitInPage(win, `location.hash === '#/timetable'`, 5_000)
    const tt = await js<{ courses: { name: string; slots: unknown[] }[] }>(`window.gsd.invoke('timetable:get')`)
    const slots = tt.courses.reduce((n, c) => n + c.slots.length, 0)
    if (slots !== ready.total) throw new Error(`课表里有 ${slots} 个上课时间，核对页保存的是 ${ready.total} 条`)
    await shot('import_saved')
    return { recognized: first.total, pendingAtFirst: first.pending, warnings: first.warnings, savedDisabledAtFirst: first.disabled, handled: edited, saved: ready.total, courses: tt.courses.length }
  })

  await check('chat', async () => {
    const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    // GSD_SMOKE_SHOTS 里写了 /chat 才截聊天的图
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/chat')
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(600)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    const fake = new FakeOpenAi()
    await fake.start()
    ctx.llmOverride.config = {
      deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') },
      qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') },
    }
    ctx.llmOverride.keys = { deepseek: 'sk-smoke-fake-deepseek-0000', qwen: 'sk-smoke-fake-qwen-0000' }
    ctx.refreshVlm()
    try {
      const before = countMessages(db)
      await js(`location.hash = '#/'`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="chat-input"]')`, 5_000)
      const say = async (text: string) => {
        await js(`(() => {
          const i = document.querySelector('[data-smoke="chat-input"]')
          i.value = ${JSON.stringify(text)}
          i.dispatchEvent(new Event('input'))
          document.querySelector('[data-smoke="chat-send"]').click()
        })()`)
      }
      const lastHer = `(() => { const l = [...document.querySelectorAll('[data-smoke="chat-msg"][data-from="her"]')].at(-1); return l ? { text: l.querySelector('p').innerText.trim(), streaming: l.dataset.streaming === '1', hint: l.querySelector('[data-smoke="chat-hint"]')?.innerText.trim() ?? '' } : null })()`
      const waitDone = async (count: number) => {
        await waitInPage(win, `document.querySelectorAll('[data-smoke="chat-msg"][data-from="her"][data-streaming="0"]').length >= ${count}`, 15_000)
        return js<{ text: string; streaming: boolean; hint: string }>(lastHer)
      }
      const herDone = () => js<number>(`document.querySelectorAll('[data-smoke="chat-msg"][data-from="her"][data-streaming="0"]').length`)

      // 1. 正常：DeepSeek 慢慢吐字，页面上能看到半句（流式）
      const reply = '在呢。今天的课我都记着，先把实验报告的第一段写了吧。'
      fake.set('deepseek', { mode: 'ok', reply, delayMs: 150, chunkDelayMs: 90 })
      const n0 = await herDone()
      // 之前的检查里人物可能已经先开口说过（提醒带出来的主动消息），不一定成对
      const shown0 = await js<number>(`document.querySelectorAll('[data-smoke="chat-msg"]').length`)
      await say('今天还有什么安排？')
      const partial = (await waitInPage(
        win,
        `(() => { const h = ${lastHer}; return h && h.streaming && h.text.length > 0 && h.text.length < ${[...reply].length} ? h.text : '' })()`,
        8_000,
      )) as string
      const first = await waitDone(n0 + 1)
      if (first.text !== reply) throw new Error(`回复不对：${first.text}`)
      await shot('chat')
      const req = fake.requests.at(-1)!
      const msgs = req.body.messages as { role: string; content: unknown }[]
      const sys = String(msgs[0].content)
      const sent = {
        provider: req.provider,
        messages: msgs.length,
        hasPersona: sys.includes('【人设】') && sys.includes('伊蕾娜'),
        hasSnapshot: sys.includes('【现在】') && sys.includes('【今日课程】'),
        lastIsUser: msgs.at(-1)?.role === 'user' && msgs.at(-1)?.content === '今天还有什么安排？',
        hasImage: JSON.stringify(req.body).includes('image_url'),
        chars: JSON.stringify(req.body).length,
      }
      if (!sent.hasPersona || !sent.hasSnapshot || !sent.lastIsUser || sent.hasImage) throw new Error(`请求内容不对：${JSON.stringify(sent)}`)

      // 2. 主模型出错 → 通义千问接上
      fake.set('deepseek', { mode: 'error', status: 500 })
      fake.set('qwen', { mode: 'ok', reply: '我换了条魔法线路，照样在。' })
      await say('你还在吗？')
      const second = await waitDone(n0 + 2)
      if (!second.hint.includes('通义千问')) throw new Error(`换了备用模型却没有提示：${JSON.stringify(second)}`)

      // 3. 两家都出错 → 离线回复；日程照常（SPEC-AI-5）
      fake.set('qwen', { mode: 'error', status: 503 })
      await say('再说一句')
      const third = await waitDone(n0 + 3)
      if (third.text !== ELAINA.offline) throw new Error(`离线回复不对：${third.text}`)
      const today = await js<{ blocks: unknown[] }>(`window.gsd.invoke('todo:today')`)
      await shot('chat_offline')

      // 4. 刷新页面，记录还在
      await js(`location.reload()`)
      await waitInPage(win, `document.querySelectorAll('[data-smoke="chat-msg"]').length >= ${shown0 + 6}`, 10_000)
      const stored = countMessages(db) - before
      if (stored !== 6) throw new Error(`库里新存了 ${stored} 条，应为 6 条`)
      return {
        streamedPartial: partial.length,
        reply: first.text.length,
        request: sent,
        switchedHint: second.hint,
        offlineHint: third.hint,
        todoReadableWhileOffline: Array.isArray(today.blocks),
        stored,
        requests: fake.requests.map((r) => r.provider),
      }
    } finally {
      ctx.llmOverride.config = null
      ctx.llmOverride.keys = null
      ctx.refreshVlm()
      await fake.close()
    }
  })

  await check('chat_tools', async () => {
    const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/chat')
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(600)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    const fake = new FakeOpenAi()
    await fake.start()
    ctx.llmOverride.config = {
      deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') },
      qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') },
    }
    ctx.llmOverride.keys = { deepseek: 'sk-smoke-fake-deepseek-0000', qwen: 'sk-smoke-fake-qwen-0000' }
    const now = toNow(new Date())
    const tomorrow = addDays(now.date, 1)
    let eventArgs: { title: string; date: string; start: string; end: string } | null = null
    const helper = ctx.todo.saveTask({ title: '冒烟测试报告', kind: 'homework', estimateMin: 30, deadline: { date: addDays(now.date, 2), time: '23:59' } })
    const lastUser = (body: Record<string, unknown>) => String([...(body.messages as { role: string; content: unknown }[])].reverse().find((m) => m.role === 'user')?.content ?? '')
    fake.respond('deepseek', (body) => {
      const msgs = body.messages as { role: string; content: unknown }[]
      const last = msgs.at(-1)!
      if (last.role === 'tool') {
        const r = JSON.parse(String(last.content)) as { outcome: string }
        return { mode: 'ok', reply: r.outcome === 'proposal' ? '方案放在下面了，你确认一下。' : '加好了，结果在下面。' }
      }
      if (lastUser(body).includes('冒烟测试作业')) {
        return { mode: 'ok', toolCall: { name: 'add_task', arguments: JSON.stringify({ title: '冒烟测试作业', kind: 'homework', estimate_min: 40, deadline_date: tomorrow, deadline_time: '23:59' }) } }
      }
      if (lastUser(body).includes('冒烟测试班会') && eventArgs) return { mode: 'ok', toolCall: { name: 'add_event', arguments: JSON.stringify(eventArgs) } }
      return { mode: 'ok', reply: '嗯。' }
    })
    const cleanup: (() => void)[] = []
    try {
      await js(`location.hash = '#/'`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="chat-input"]')`, 5_000)
      const say = async (text: string) => {
        await js(`(() => {
          const i = document.querySelector('[data-smoke="chat-input"]')
          i.value = ${JSON.stringify(text)}
          i.dispatchEvent(new Event('input'))
          document.querySelector('[data-smoke="chat-send"]').click()
        })()`)
      }
      const cardSel = (tool: string) => `[...document.querySelectorAll('[data-smoke="chat-card"][data-tool="${tool}"]')].at(-1)`

      // 1. 加任务：模型调 add_task → 结果卡片 → 库里有、首页今日安排重读 → 点「撤销」→ 删掉
      await say('帮我加个冒烟测试作业，明天交，四十分钟')
      await waitInPage(win, `(() => { const c = ${cardSel('add_task')}; return c && c.dataset.status === 'done' })()`, 15_000)
      const added = listTasks(db).find((t) => t.title === '冒烟测试作业')
      if (!added) throw new Error('卡片出来了，库里却没有这个任务')
      cleanup.push(() => {
        if (listTasks(db).some((t) => t.id === added.id)) ctx.todo.deleteTask(added.id)
      })
      await shot('chat_tools')
      await js(`${cardSel('add_task')}.querySelector('[data-smoke="chat-card-undo"]').click()`)
      await waitInPage(win, `(() => { const c = ${cardSel('add_task')}; return c && c.dataset.status === 'undone' })()`, 5_000)
      if (listTasks(db).some((t) => t.id === added.id)) throw new Error('撤销以后任务还在')

      // 2. 冲突的活动：压在「冒烟测试报告」第一段上 → 待确认卡片，库里没有活动 → 点「确认调整」→ 写进库
      const block = listBlocks(db, { taskId: helper.id }).find((b) => b.status === 'planned')
      let proposal: Record<string, unknown> = { skipped: '没有空档排出测试段，跳过冲突活动这一步' }
      if (block) {
        const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
        eventArgs = { title: '冒烟测试班会', date: block.date, start: hh(block.startMin), end: hh(Math.min(block.endMin, block.startMin + 20)) }
        const eventsBefore = listEvents(db).length
        await say('明天有个冒烟测试班会')
        await waitInPage(win, `(() => { const c = ${cardSel('add_event')}; return c && c.dataset.status === 'pending' })()`, 15_000)
        if (listEvents(db).length !== eventsBefore) throw new Error('还没确认，活动就写进库了')
        await shot('chat_tools_proposal')
        await js(`${cardSel('add_event')}.querySelector('[data-smoke="chat-card-confirm"]').click()`)
        await waitInPage(win, `(() => { const c = ${cardSel('add_event')}; return c && c.dataset.status === 'applied' })()`, 5_000)
        const ev = listEvents(db).find((e) => e.title === '冒烟测试班会')
        if (!ev) throw new Error('确认以后库里没有这个活动')
        cleanup.push(() => removeEvent(db, ev.id))
        const moved = listBlocks(db, { taskId: helper.id }).every((b) => b.date !== ev.date || b.endMin <= clockMinutes(ev.start) || b.startMin >= clockMinutes(ev.end))
        if (!moved) throw new Error('确认以后测试段还压在活动上')
        proposal = { pendingThenApplied: true, eventWritten: true, blockMoved: moved }
      }
      return { addTask: { card: true, written: true, undone: true }, addEvent: proposal, requests: fake.requests.length }
    } finally {
      fake.respond('deepseek', null)
      for (const f of cleanup) {
        try {
          f()
        } catch {
          // 清理失败不影响结果
        }
      }
      try {
        ctx.todo.deleteTask(helper.id)
      } catch {
        // 已经删了
      }
      ctx.llmOverride.config = null
      ctx.llmOverride.keys = null
      ctx.refreshVlm()
      await fake.close()
    }
  })

  await check('memory', async () => {
    const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    const shoot = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/chat')
    const shot = async (name: string) => {
      if (!shoot) return
      await sleep(600)
      mkdirSync(outDir, { recursive: true })
      writeFileSync(join(outDir, `smoke_${tag}_${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    const fake = new FakeOpenAi()
    await fake.start()
    ctx.llmOverride.config = {
      deepseek: { ...DEFAULT_MODEL_CONFIG.deepseek, baseUrl: fake.baseUrl('deepseek') },
      qwen: { ...DEFAULT_MODEL_CONFIG.qwen, baseUrl: fake.baseUrl('qwen') },
    }
    ctx.llmOverride.keys = { deepseek: 'sk-smoke-fake-deepseek-0000', qwen: 'sk-smoke-fake-qwen-0000' }
    const today = toNow(new Date()).date
    fake.respond('deepseek', (body) => {
      const msgs = body.messages as { role: string; content: unknown }[]
      if (String(msgs[0]?.content ?? '').includes('值得长期记住')) {
        return { mode: 'ok', reply: JSON.stringify([{ content: '冒烟测试：后天考冒烟学', type: 'plan', importance: 4, follow_at: `${addDays(today, 2)} 20:00` }]) }
      }
      if (msgs.some((m) => m.role === 'system' && String(m.content).includes('【现在由你先开口】'))) return { mode: 'ok', reply: '冒烟测试的问候：今天也加油。' }
      return { mode: 'ok', reply: '嗯，我在。' }
    })
    try {
      await js(`location.hash = '#/'`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="persona-teacher"]')`, 5_000)
      const herDone = () => js<number>(`document.querySelectorAll('[data-smoke="chat-msg"][data-from="her"][data-streaming="0"]').length`)
      const say = async (text: string) => {
        await js(`(() => {
          const i = document.querySelector('[data-smoke="chat-input"]')
          i.value = ${JSON.stringify(text)}
          i.dispatchEvent(new Event('input'))
          document.querySelector('[data-smoke="chat-send"]').click()
        })()`)
      }
      const elainaCount = countMessages(db, 'elaina')

      // 1. 切到 Alice 老师：头部换名字，记录是老师的（空的）；发一句，请求里是老师的人设
      await js(`document.querySelector('[data-smoke="persona-teacher"]').click()`)
      await waitInPage(win, `document.querySelector('.panel h2')?.innerText.includes('Alice')`, 5_000)
      const shownForTeacher = await js<number>(`document.querySelectorAll('[data-smoke="chat-msg"]').length`)
      const n0 = await herDone()
      await say('冒烟测试：老师好')
      await waitInPage(win, `document.querySelectorAll('[data-smoke="chat-msg"][data-from="her"][data-streaming="0"]').length > ${n0}`, 10_000)
      const sys = String((fake.requests.at(-1)!.body.messages as { content: unknown }[])[0].content)
      const teacherPrompt = sys.includes('Alice') && !sys.includes('你是「伊蕾娜」')
      if (!teacherPrompt) throw new Error('切到老师以后，请求里的人设不是老师')
      const teacherCount = countMessages(db, 'teacher')
      if (teacherCount !== 2) throw new Error(`老师名下应有 2 条记录，实际 ${teacherCount}`)
      await shot('chat_teacher')

      // 2. 切回伊蕾娜：记录还是伊蕾娜原来那些
      await js(`document.querySelector('[data-smoke="persona-elaina"]').click()`)
      await waitInPage(win, `document.querySelector('.panel h2')?.innerText.includes('伊蕾娜')`, 5_000)
      await waitInPage(win, `document.querySelectorAll('[data-smoke="chat-msg"]').length === ${Math.min(elainaCount, 50)}`, 5_000)
      if (countMessages(db, 'elaina') !== elainaCount) throw new Error('切换人物把伊蕾娜的记录改了')

      // 3. 主动消息：今天还没问候过 → 人物先开口（睡觉时段不说话，跳过）
      let greeting: unknown = { skipped: '现在是睡觉时段，主动消息不说话' }
      if (!isQuiet(nowOf(Date.now()).minute, getScheduleConfig(db))) {
        setSetting(db, CARE_STATE_KEY, { greetedOn: null, lastCareAt: null })
        ctx.proactive.tick(true)
        const text = await waitInPage(
          win,
          `(() => { const l = [...document.querySelectorAll('[data-smoke="chat-msg"][data-proactive="greeting"][data-streaming="0"]')].at(-1); return l ? l.querySelector('p').innerText.trim() : '' })()`,
          10_000,
        )
        // 同一天再 tick 不再问候
        ctx.proactive.tick(true)
        await ctx.proactive.idle()
        const greetings = await js<number>(`document.querySelectorAll('[data-smoke="chat-msg"][data-proactive="greeting"]').length`)
        if (greetings !== 1) throw new Error(`今天问候了 ${greetings} 次，应为 1 次`)
        greeting = { shown: String(text).length > 0, once: true }
        await shot('chat_greeting')
      }

      // 4. 整理出一条记忆 → 设置 → 人物显示个数 → 删除全部记忆
      const info = await ctx.memory.extract()
      const status = ctx.memory.status()
      if (status.count < 1) throw new Error(`整理以后记忆是 ${status.count} 件：${JSON.stringify(info)}`)
      await js(`location.hash = '#/settings/persona'`)
      await waitInPage(win, `(document.querySelector('[data-smoke="memory-count"]')?.innerText ?? '').includes('${status.count} 件事')`, 5_000)
      await shot('persona_page')
      await js(`window.confirm = () => true; document.querySelector('[data-smoke="memory-clear"]').click()`)
      await waitInPage(win, `!!document.querySelector('[data-smoke="memory-cleared"]')`, 5_000)
      const after = { memories: ctx.memory.status().count, messages: countMessages(db) }
      if (after.memories !== 0 || after.messages !== 0) throw new Error(`删除以后还剩：${JSON.stringify(after)}`)
      await js(`location.hash = '#/'`)
      await waitInPage(win, `document.querySelectorAll('[data-smoke="chat-msg"]').length === 0`, 5_000)
      return { teacher: { shownBefore: shownForTeacher, prompt: teacherPrompt, stored: teacherCount }, elainaKept: elainaCount, greeting, memory: { extracted: status.count, embed: status.embed, cleared: after } }
    } finally {
      fake.respond('deepseek', null)
      try {
        ctx.chat.setPersona('elaina')
      } catch {
        // 正在回就算了
      }
      ctx.llmOverride.config = null
      ctx.llmOverride.keys = null
      ctx.refreshVlm()
      await fake.close()
    }
  })

  await check('desktop', async () => {
    const title = '冒烟·桌面勾选'
    const original = getScheduleConfig(db)
    const seen: string[] = []
    const off = bus.on('task_done', (e) => seen.push(e.title))
    todo.setConfig({ dayStart: '00:00', dayEnd: '24:00', minFreeSlot: 5, shortSlot: 5 })
    let taskId: number | null = null
    try {
      const d = await ctx.desktop.start()
      const w = d.window
      if (!w) throw new Error('桌面窗口没有建出来')
      if (w.webContents.isLoading()) await new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()))
      const js = <T>(code: string) => w.webContents.executeJavaScript(code, true) as Promise<T>
      await waitInPage(w, `!!document.querySelector('[data-smoke="desktop"] [data-smoke="todo-card"]')`, 8_000)
      // 桌面页开着的时候在主进程里新建任务（= 主窗口里保存）：卡片不靠焦点、鼠标、定时器，2 秒内就出现
      const savedAt = Date.now()
      taskId = todo.saveTask({ title, kind: 'flexible', estimateMin: 15 }).id
      const box = await waitInPage(
        w,
        `(() => {
          const row = [...document.querySelectorAll('[data-smoke="desktop"] [data-smoke="todo-row"]')].find((r) => r.textContent.includes(${JSON.stringify(title)}))
          const cb = row?.querySelector('input[type="checkbox"]')
          if (!cb) return ''
          const r = cb.getBoundingClientRect()
          return JSON.stringify({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) })
        })()`,
        2_000,
      ).catch(async (e: unknown) => {
        const text = await js<string>(`document.querySelector('[data-smoke="desktop"]')?.innerText.replace(/\\s+/g, ' ').slice(0, 300) ?? '没有桌面页'`)
        throw new Error(`${e instanceof Error ? e.message.slice(0, 40) : String(e)}…；桌面页上是：${text}`)
      })
      const appearedMs = Date.now() - savedAt
      const at = JSON.parse(String(box)) as { x: number; y: number }
      d.push({ kind: 'pointer', event: { type: 'move', ...at } })
      await sleep(150)
      const hovered = await js<boolean>(`!!document.querySelector('[data-smoke="todo-card"].gsd-hover')`)
      d.push({ kind: 'pointer', event: { type: 'down', ...at } })
      d.push({ kind: 'pointer', event: { type: 'up', ...at } })
      for (let i = 0; i < 50 && !seen.includes(title); i++) await sleep(100)
      if (!seen.includes(title)) throw new Error('在桌面待办卡上点了勾选框，没有收到 task_done')
      d.push({ kind: 'pointer', event: { type: 'leave' } })
      const synthetic = await js<number>(`[...document.querySelectorAll('[data-smoke="desktop"] [data-smoke="todo-row"]')].filter((r) => r.textContent.includes(${JSON.stringify(title)}) && r.querySelector('input[type="checkbox"]')?.checked).length`)
      return { appearedMs, hoverClass: hovered, taskDone: true, checkedRows: synthetic }
    } finally {
      off()
      ctx.desktop.stop()
      if (taskId !== null) todo.deleteTask(taskId)
      todo.setConfig(original)
    }
  })

  await check('player', async () => {
    const { player, library } = ctx
    if (!library.has('island')) return { skipped: '这台电脑上没有岛屿视频（设置 → 资源目录），跳过' }
    const seen: { clip: string | null; variant: string; gapMs: number | null }[] = []
    const off = player.onStarted((e) => seen.push({ clip: e.d.clip, variant: e.d.variant, gapMs: e.report.prev?.gapMs ?? null }))
    try {
      const d = await ctx.desktop.start()
      const w = d.window
      if (!w) throw new Error('桌面窗口没有建出来')
      const consoleLines: string[] = []
      w.webContents.on('console-message', (e) => consoleLines.push(`${e.level} ${e.message.slice(0, 160)}`))
      const waitSeen = async (pred: () => boolean, ms: number, what: string) => {
        const end = Date.now() + ms
        while (!pred()) {
          if (Date.now() > end) {
            const page = await w.webContents
              .executeJavaScript(`JSON.stringify({ player: !!window.__gsdPlayer, videos: [...document.querySelectorAll('video')].map((v) => [v.src.split('/').pop(), v.readyState, v.error?.code ?? null, v.paused, v.style.opacity, v.style.zIndex, Math.round(v.currentTime * 24)]) })`, true)
              .catch((x: unknown) => String(x))
            throw new Error(`等了 ${ms / 1000} 秒没等到${what}；播过：${seen.map((x) => x.clip ?? '(空场)').join(' → ') || '没有'}；页面：${page}；控制台：${consoleLines.slice(-6).join(' | ')}；状态：${JSON.stringify({ ready: player.status().ready, reason: player.status().reason })}`)
          }
          await sleep(100)
        }
      }
      // 这一项只看 13 号的岛屿：日程把人物带去教室 / 木屋（14 号）的话就对不上，先关掉场景串联
      player.debug({ kind: 'flow', on: false })
      player.debug({ kind: 'scene', scene: 'island' })
      // 前面 desktop 一项已经开过桌面窗口：这次是接着播（同一段，不算新开始），所以看主进程有没有在播的段
      await waitSeen(() => seen.length > 0 || player.status().layers.some((l) => l.seq > 0), 15_000, '第一段开始')
      const first = seen[0]?.clip ?? player.status().layers[0]?.clip ?? null
      player.debug({ kind: 'rate', rate: 2 })
      player.debug({ kind: 'time', time: 'morning' })
      await waitSeen(() => seen.some((x) => x.clip === 'A1_idle' && x.variant === 'morning'), 40_000, '早上的待机')
      const mark = seen.length
      player.debug({ kind: 'event', event: 'task_done' })
      await waitSeen(() => {
        const s = seen.slice(mark).map((x) => x.clip)
        const i = s.indexOf('B3_cheer')
        return i >= 0 && s.slice(i + 1).includes('A1_idle')
      }, 40_000, ' B3_cheer → A1_idle')
      // 不是 16:9 的窗口：人物层按 cover 换算
      w.setContentSize(1000, 800)
      await sleep(600)
      const js = <T>(code: string) => w.webContents.executeJavaScript(code, true) as Promise<T>
      const got = await js<{ rects: Record<string, { left: number; top: number; width: number; height: number } | null>; vw: number; vh: number }>(
        `({ rects: window.__gsdPlayer?.rects() ?? {}, vw: innerWidth, vh: innerHeight })`,
      )
      const clip = library.manifests.morning?.clips.A1_idle?.views.main
      const r = got.rects.elaina
      if (!clip || !r) throw new Error('人物层没有在播')
      const f = coverFit({ width: got.vw, height: got.vh }, { width: 2560, height: 1440 })
      const want = { left: f.x + clip.x * f.scale, top: f.y + clip.y * f.scale, width: clip.w * f.scale, height: clip.h * f.scale }
      const err = Math.max(...(['left', 'top', 'width', 'height'] as const).map((k) => Math.abs(r[k] - want[k])))
      if (err > 1) throw new Error(`人物层位置差了 ${err.toFixed(1)} px：${JSON.stringify(r)} ≠ ${JSON.stringify(want)}`)
      // 待办卡要画在视频上面（Windows 12-13 复测：视频的 z-index 盖住了卡片，看不见但点得到）。
      // 视频本来不接鼠标，临时让它们接，看卡片中心最上面的是谁
      const onTop = await js<{ card: boolean; top: string }>(`(() => {
        const card = document.querySelector('.cards .card')
        if (!card) return { card: false, top: '没有卡片' }
        const vs = [...document.querySelectorAll('video')]
        vs.forEach((v) => (v.style.pointerEvents = 'auto'))
        const b = card.getBoundingClientRect()
        const el = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 40))
        vs.forEach((v) => (v.style.pointerEvents = ''))
        return { card: !!el && card.contains(el), top: el ? el.tagName + '.' + el.className : '无' }
      })()`)
      if (!onTop.card) throw new Error(`待办卡被盖住了，卡片位置最上面的是 ${onTop.top}`)
      const st = player.status()
      return {
        first,
        sequence: seen.slice(mark).map((x) => x.clip),
        window: `${got.vw}×${got.vh}`,
        rectErrPx: Math.round(err * 100) / 100,
        cardOnTop: onTop.top,
        gapsMs: seen.slice(mark).map((x) => x.gapMs),
        stalls: st.stalls,
        bgLoops: player.bgLoops.length,
      }
    } finally {
      off()
      player.debug({ kind: 'rate', rate: 1 })
      player.debug({ kind: 'time', time: null })
      player.debug({ kind: 'flow', on: true })
      ctx.desktop.stop()
    }
  })

  // 首页的两个视频（SyncLoop）。原来一直跳回开头，画面停在第 0 秒，而 player 一项只看桌面窗口，没查出来（12-22）
  await check('home', async () => {
    const media = ctx.player.home()
    if (!media) return { skipped: '这台电脑上没有岛屿视频（设置 → 资源目录），跳过' }
    const count = media.overlay ? 2 : 1
    const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>
    /** 在页面里连着看 ms 毫秒：每个视频的速度、每秒帧数、跳转次数，两个之间最多差几帧 */
    const watchVideos = (ms: number) =>
      js<{ at: number[]; speed: number[]; fps: number[]; seeks: number[]; apart: number }>(`(async () => {
        const vs = [...document.querySelectorAll('[data-smoke="home-video"]')]
        const frames = () => vs.map((v) => v.getVideoPlaybackQuality().totalVideoFrames)
        const seeks = vs.map(() => 0)
        const onSeek = vs.map((v, i) => () => seeks[i]++)
        vs.forEach((v, i) => v.addEventListener('seeking', onSeek[i]))
        const t0 = performance.now(), from = vs.map((v) => v.currentTime), f0 = frames()
        let apart = 0
        while (performance.now() - t0 < ${ms}) {
          await new Promise((r) => requestAnimationFrame(r))
          apart = Math.max(apart, ...vs.map((v) => Math.abs(v.currentTime - vs[0].currentTime) * 24))
        }
        const s = (performance.now() - t0) / 1000, f1 = frames()
        vs.forEach((v, i) => v.removeEventListener('seeking', onSeek[i]))
        const r2 = (x) => Math.round(x * 100) / 100
        return { at: vs.map((v) => r2(v.currentTime)), speed: vs.map((v, i) => r2((v.currentTime - from[i]) / s)), fps: f1.map((n, i) => r2((n - f0[i]) / s)), seeks, apart: r2(apart) }
      })()`)
    const smooth = (r: Awaited<ReturnType<typeof watchVideos>>, when: string) => {
      const bad = r.speed.length !== count || r.speed.some((x) => x < 0.9 || x > 1.1) || r.fps.some((x) => x < 18) || r.seeks.some((x) => x > 0) || r.apart > 2
      if (bad) throw new Error(`${when}首页视频播得不对（速度应约 1.0、约 24 帧/秒、不跳转、相差 ≤ 2 帧）：${JSON.stringify(r)}`)
      return r
    }
    // 先离开再打开：每次打开都是新的 <video>
    await js(`location.hash = '#/settings/diag'`)
    await waitInPage(win, `!document.querySelector('.scene')`, 5_000)
    await js(`location.hash = '#/'`)
    // 等播起来；一直播不起来也往下量，报错里才有数字
    await waitInPage(win, `(() => { const vs = [...document.querySelectorAll('[data-smoke="home-video"]')]; return vs.length === ${count} && vs.every((v) => v.currentTime > 0.2) })()`, 5_000).catch(() => {})
    const playing = smooth(await watchVideos(2_000), '')
    // 藏起来：停住不动；回来：从停下的地方接着播
    win.hide()
    let hidden: { visibility: string; paused: boolean[]; at: number[] }
    try {
      await sleep(500)
      hidden = await js(
        `(() => { const vs = [...document.querySelectorAll('[data-smoke="home-video"]')]; return { visibility: document.visibilityState, paused: vs.map((v) => v.paused), at: vs.map((v) => v.currentTime) } })()`,
      )
    } finally {
      win.showInactive()
    }
    if (hidden.visibility !== 'hidden' || !hidden.paused.every(Boolean)) throw new Error(`主窗口藏起来了，首页视频没停：${JSON.stringify(hidden)}`)
    await sleep(500)
    const back = smooth(await watchVideos(500), '窗口回来以后')
    if (back.at.some((t, i) => t < hidden.at[i] || t > hidden.at[i] + 1.5)) throw new Error(`窗口回来以后不是接着播：停在 ${hidden.at.join('、')} 秒，1 秒后在 ${back.at.join('、')} 秒`)
    // 跳到快结尾的地方，看转过一圈
    await js(`document.querySelectorAll('[data-smoke="home-video"]').forEach((v) => (v.currentTime = v.duration - 0.5))`)
    await waitInPage(win, `[...document.querySelectorAll('[data-smoke="home-video"]')].every((v) => v.currentTime > 0.2 && v.currentTime < 4)`, 5_000)
    const looped = smooth(await watchVideos(500), '转过一圈以后')
    // 离开首页，别在后面几项检查时还放着两个视频
    await js(`location.hash = '#/settings/diag'`)
    return { time: media.time, playing, hiddenAt: hidden.at.map((t) => Math.round(t * 100) / 100), back, looped }
  })

  // 14 号：日程状态 → 晚安卡、卡片换角、浮层窗口（确认框、输入条）、头顶气泡（假的聊天流）
  await check('dayflow', async () => {
    const { dayflow } = ctx
    const states: string[] = []
    const off = bus.on('schedule_state', (e) => states.push(e.state))
    const popupsEnv = process.env.GSD_POPUPS
    process.env.GSD_POPUPS = '1'
    let svc: DesktopService | null = null
    try {
      const d = await ctx.desktop.start()
      svc = d.service
      const w = d.window
      if (!w) throw new Error('桌面窗口没有建出来')
      if (w.webContents.isLoading()) await new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()))
      const js = <T>(code: string) => w.webContents.executeJavaScript(code, true) as Promise<T>
      // 卡片：今日课程 + 今日待办
      await waitInPage(w, `!!document.querySelector('[data-smoke="desktop-cards"] .today') && !!document.querySelector('[data-smoke="desktop-cards"] [data-smoke="todo-card"]')`, 8_000)
      // 强制「睡觉」：发 schedule_state，桌面换晚安卡；再放开
      dayflow.force('sleep')
      await waitInPage(w, `!!document.querySelector('[data-smoke="goodnight-card"]') && !document.querySelector('[data-smoke="todo-card"]')`, 3_000)
      dayflow.force(null)
      // 放开以后回到真实的日程状态：半夜跑的时候本来就是睡觉，还是晚安卡（15 号 Windows 补测时发现）
      const real = dayflow.view().state
      await waitInPage(w, real === 'sleep' ? `!!document.querySelector('[data-smoke="goodnight-card"]')` : `!!document.querySelector('[data-smoke="todo-card"]')`, 3_000)
      // 卡片换到左下角：贴着工作区左下（普通窗口模式工作区边距是 0，离边 24 px）
      await svc.setCards({ corner: 'bl' })
      const bl = await waitInPage(
        w,
        `(() => { const r = document.querySelector('[data-smoke="desktop-cards"]').getBoundingClientRect(); return Math.abs(r.left - 24) <= 1 && Math.abs(innerHeight - r.bottom - 24) <= 1 ? JSON.stringify({ left: r.left, bottomGap: innerHeight - r.bottom }) : '' })()`,
        3_000,
      )
      await svc.setCards({ corner: 'tr' })
      // 「整个写完了吗」在浮层窗口里（壁纸层在桌面图标下面、没有键盘）
      svc.openPopup({ kind: 'finish', taskId: 0, title: '冒烟·浮层' }, { x: 900, y: 40, width: 360, height: 200, side: 'left' })
      const pw = svc.popup.window
      if (!pw) throw new Error('浮层窗口没有建出来')
      if (pw.webContents.isLoading()) await new Promise<void>((r) => pw.webContents.once('did-finish-load', () => r()))
      await waitInPage(pw, `!!document.querySelector('[data-smoke="popup"] [data-smoke="finish-dialog"]')`, 5_000)
      const finishBounds = pw.getBounds()
      // 「还有剩余」的分钟数：1–6000 的整数都能填（Windows 12-14 复测：原来 step=5，20、30 都提交不了）
      const minutes = await pw.webContents.executeJavaScript(
        `(async () => {
          ;[...document.querySelectorAll('[data-smoke="finish-dialog"] button')].find((b) => b.textContent.includes('还有剩余'))?.click()
          await new Promise((r) => setTimeout(r, 100))
          const i = document.querySelector('[data-smoke="finish-dialog"] input[type="number"]')
          if (!i) return null
          const ok = (v) => { i.value = String(v); return i.checkValidity() }
          return { valid: [1, 15, 20, 30, 6000].filter(ok), invalid: [0, 6001, 2.5].filter((v) => !ok(v)) }
        })()`,
        true,
      )
      if (!minutes || minutes.valid.length !== 5 || minutes.invalid.length !== 3) throw new Error(`「还有剩余」的分钟数校验不对：${JSON.stringify(minutes)}`)
      const closed = new Promise<boolean>((r) => {
        const t = setTimeout(() => r(false), 3_000)
        pw.once('closed', () => {
          clearTimeout(t)
          r(true)
        })
      })
      svc.popup.done('closed')
      if (!(await closed)) throw new Error('浮层没有关掉')
      // 点人物的输入条
      svc.openPopup({ kind: 'chat', persona: 'elaina' }, { x: 600, y: 300, width: 80, height: 8, side: 'above' })
      const cw = svc.popup.window
      if (!cw) throw new Error('输入条没有建出来')
      if (cw.webContents.isLoading()) await new Promise<void>((r) => cw.webContents.once('did-finish-load', () => r()))
      await waitInPage(cw, `!!document.querySelector('[data-smoke="quick-chat"] input')`, 5_000)
      const chatBounds = cw.getBounds()
      // 假的一句聊天流（两个窗口都收）：输入条开着时回复显示在输入条里，头顶不弹（Windows 12-14 复测：输入条盖住了气泡）
      const turnId = 'smoke-bubble'
      const send = (e: ChatStreamEvent) => {
        w.webContents.send(CHAT_STREAM_CHANNEL, e)
        if (!cw.isDestroyed()) cw.webContents.send(CHAT_STREAM_CHANNEL, e)
      }
      send({ kind: 'start', turnId, persona: 'elaina' })
      send({ kind: 'delta', turnId, text: '冒烟测试的' })
      send({ kind: 'delta', turnId, text: '一句话' })
      await waitInPage(cw, `(document.querySelector('[data-smoke="quick-reply"]')?.textContent ?? '').includes('冒烟测试的一句话')`, 3_000)
      const headWhileOpen = await js<boolean>(`!!document.querySelector('[data-smoke="head-bubble"], [data-smoke="side-bubble"]')`)
      if (headWhileOpen) throw new Error('输入条开着时头顶还在弹气泡（会被输入条盖住）')
      const closedChat = new Promise<void>((r) => cw.once('closed', () => r()))
      svc.popup.close()
      await closedChat
      // 关掉输入条：还没消失的回复回到头顶（人物不在画面上时放在卡片旁边）
      const bubble = await waitInPage(
        w,
        `(() => { const b = document.querySelector('[data-smoke="head-bubble"], [data-smoke="side-bubble"]'); return b && b.textContent.includes('冒烟测试的一句话') ? b.dataset.smoke : '' })()`,
        3_000,
      )
      // 系统开了「减弱动态效果」时说完的气泡也看得见（Windows 12-15 复测：淡出动画的延迟被全局规则清零，马上透明）
      const dbg = w.webContents.debugger
      dbg.attach('1.3')
      let reducedOpacity: number
      try {
        await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
        send({ kind: 'done', turnId, message: null, switched: false, offline: null, stopped: false })
        await new Promise((r) => setTimeout(r, 400))
        reducedOpacity = await js<number>(`(() => { const b = document.querySelector('[data-smoke="head-bubble"], [data-smoke="side-bubble"]'); return b ? Number(getComputedStyle(b).opacity) : -1 })()`)
      } finally {
        await dbg.sendCommand('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
        dbg.detach()
      }
      if (reducedOpacity < 0.99) throw new Error(`减弱动态效果时说完的气泡看不见（不透明度 ${reducedOpacity}）`)
      const cardsOk = await js<boolean>(`!!document.querySelector('[data-smoke="desktop-cards"] [data-smoke="todo-card"]')`)
      return {
        states,
        cornerBl: JSON.parse(String(bl)),
        finishPopup: finishBounds,
        finishMinutes: minutes,
        chatPopup: chatBounds,
        bubble,
        reducedOpacity,
        cardsOk,
      }
    } finally {
      off()
      dayflow.force(null)
      if (popupsEnv === undefined) delete process.env.GSD_POPUPS
      else process.env.GSD_POPUPS = popupsEnv
      await svc?.setCards({ corner: 'tr', collapsed: false }).catch(() => {})
      ctx.desktop.stop()
    }
  })

  // 15 号：首次启动向导（自动跑的模式不弹，这里手动打开走一遍）、导出验收记录（只有计数，不含课程名）
  await check('release', async () => {
    const before = (await win.webContents.executeJavaScript(`window.gsd.invoke('onboarding:get')`, true)) as { show: boolean; state: { doneAt: number | null } }
    if (before.show) throw new Error('启动验证模式下向导不该自动弹')
    await win.webContents.executeJavaScript(`location.hash = '#/welcome'`, true)
    const steps: string[] = []
    const narrowOverflow: Record<number, number> = {}
    const shotWelcome = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').includes('/welcome')
    for (const step of WIZARD_STEPS) {
      await waitInPage(win, `!!document.querySelector('[data-smoke="welcome-step-${step}"]')`, 8_000)
      // 旁边的小魔女在，气泡里有话
      await waitInPage(win, `!!document.querySelector('[data-smoke="chibi"]') && (document.querySelector('[data-smoke="chibi-say"]')?.textContent ?? '').trim().length > 0`, 8_000)
      if (step === 'import') await waitInPage(win, `!!document.querySelector('[data-smoke="welcome-import"]')`, 3_000)
      if (step === 'routine') {
        // 窄窗口下作息固定项不能横着溢出（Windows 1201 复测：内容区 1080 时右边操作列出了可见区）
        await waitInPage(win, `!!document.querySelector('[data-smoke="routine-row"]')`, 5_000)
        const [w0, h0] = win.getContentSize()
        for (const width of [1100, 1080, 960]) {
          win.setContentSize(width, 660)
          await sleep(300)
          const over = Number(await win.webContents.executeJavaScript(`(() => { const p = document.querySelector('.pane'); return p.scrollWidth - p.clientWidth })()`, true))
          narrowOverflow[width] = over
          if (shotWelcome && width === 960) {
            await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="routine-row"]').scrollIntoView({ block: 'center' })`, true)
            await sleep(200)
            mkdirSync(outDir, { recursive: true })
            writeFileSync(join(outDir, `smoke_${tag}_welcome_routine_narrow.png`), (await win.webContents.capturePage()).toPNG())
          }
          if (over > 0) throw new Error(`向导作息页在 ${width} 宽时横向溢出 ${over} px`)
        }
        win.setContentSize(w0, h0)
        await sleep(300)
      }
      steps.push(step)
      if (shotWelcome) {
        // 看界面改动用：每一步等小魔女说完再截，浅色、深色各一张（GSD_SMOKE_SHOTS 里有 /welcome 时）
        await sleep(step === 'welcome' || step === 'done' ? 6_000 : 4_500)
        mkdirSync(outDir, { recursive: true })
        for (const theme of ['light', 'dark'] as const) {
          await win.webContents.executeJavaScript(`document.querySelector('meta[name="color-scheme"]').content = '${theme}'`, true)
          await sleep(250)
          writeFileSync(join(outDir, `smoke_${tag}_welcome_${step}_${theme}.png`), (await win.webContents.capturePage()).toPNG())
        }
        await win.webContents.executeJavaScript(`document.querySelector('meta[name="color-scheme"]').content = 'light dark'`, true)
      }
      if (step !== 'done') await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="welcome-next"]').click()`, true)
    }
    // 换页后小魔女先挥手 / 欢呼再开口；这段时间里点她不能把开口吃掉（Windows 1201 复测：点了以后气泡一直空着）
    const pokeEarly: Record<string, number> = {}
    for (const step of ['welcome', 'done'] as const) {
      await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="welcome-goto-${step}"]').click()`, true)
      await waitInPage(win, `!!document.querySelector('[data-smoke="welcome-step-${step}"]')`, 3_000)
      await sleep(180)
      await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="chibi-poke"]').click()`, true)
      pokeEarly[step] = Number(
        await waitInPage(win, `(document.querySelector('[data-smoke="chibi-say"]')?.textContent ?? '').trim().length`, 5_000),
      )
    }
    await win.webContents.executeJavaScript(`document.querySelector('[data-smoke="welcome-finish"]').click()`, true)
    await waitInPage(win, `!!document.querySelector('[data-smoke="app"]') && !document.querySelector('[data-smoke="welcome"]')`, 5_000)
    const after = (await win.webContents.executeJavaScript(`window.gsd.invoke('onboarding:get')`, true)) as { state: { doneAt: number | null; skipped: boolean }; checks: Record<string, unknown> }
    if (after.state.doneAt === null || after.state.skipped) throw new Error(`向导走完了却没记下：${JSON.stringify(after.state)}`)
    // 在诊断页点「导出验收记录」：写出来的文件里只能有计数，不能有前面录的课程名、任务名
    await win.webContents.executeJavaScript(`location.hash = '#/settings/diag'`, true)
    await waitInPage(win, `!!document.querySelector('[data-smoke="record-export"]')`, 5_000)
    await win.webContents.executeJavaScript(
      `(() => { const s = document.querySelector('[data-smoke="record-note"]'); s.value = 'offline'; s.dispatchEvent(new Event('change')); document.querySelector('[data-smoke="record-export"]').click() })()`,
      true,
    )
    const shown = String(await waitInPage(win, `document.querySelector('[data-smoke="record-done"].ok')?.textContent ?? ''`, 20_000))
    const file = shown.replace(/^已写到\s*/, '').trim()
    const text = readFileSync(file, 'utf8')
    const rec = JSON.parse(text) as { kind: string; note: string; db: { courses: number; migration: number; sqlite: string }; keys: Record<string, boolean>; ocr: Record<string, unknown> }
    if (rec.kind !== 'gsd-acceptance-record' || rec.note !== 'offline') throw new Error(`记录的种类不对：${rec.kind} ${rec.note}`)
    if (rec.db.migration !== MIGRATIONS.length || !(rec.db.courses > 0)) throw new Error(`记录里的库状态不对：${JSON.stringify(rec.db)}`)
    const leaked = ['高等数学', '计算机网络', '冒烟测试', 'sk-'].filter((w) => text.includes(w))
    if (leaked.length) throw new Error(`验收记录里出现了不该有的文字：${leaked.join('、')}`)
    return { steps, pokeEarly, narrowOverflow, checks: after.checks, record: { file: file.replace(app.getPath('userData'), '<数据目录>'), bytes: text.length, sqlite: rec.db.sqlite, courses: rec.db.courses, ocrDeps: (rec.ocr.deps as { ok?: boolean } | undefined)?.ok ?? null } }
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
    const shots = (process.env.GSD_SMOKE_SHOTS ?? '').split(',').filter((r) => /^\/[a-z/-]*$/.test(r) && r !== '/timetable' && r !== '/settings/override' && r !== '/chat')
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
