/**
 * 注册渲染进程能调的 IPC 通道（通道表在 app/shared/ipc.ts）。
 * 只接受自己窗口发来的调用：页面是本地文件（或开发时的本地开发服务器），别的来源一律拒绝。
 */
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron'
import { APPEARANCE_KEY, normalizeAppearance } from '@shared/appearance'
import type { IpcChannel, IpcInvokeMap } from '@shared/ipc'
import type { Db } from './db'
import { getSetting, setSetting } from './db/settings'
import { deleteCourse, getDay, getTimetable, saveCourse, setPeriods, setTerm } from './db/timetable'
import { listEvents } from './db/schedule'
import type { Logger } from './log/logger'
import type { OcrBridge } from './ocr-bridge'
import type { ReminderService } from './reminders'
import type { RescheduleService } from './reschedule'
import type { TodoService } from './todo'
import type { ChatService } from './chat'
import type { ModelService } from './llm/models'
import type { MemoryService } from './memory'
import { PERSONAS, PERSONA_IDS } from '@shared/chat'
import type { MemcheckReport, PersonaView } from '@shared/memory'
import { IMAGE_TYPES, type ImportService } from './timetable-import'
import { CARD_CORNERS, type CardCorner, type DesktopLayout, type DesktopStats, type PlayState, type PopupAnchor, type PopupClosed, type PopupRequest, type ProbeAnswer, type ProbeView } from '@shared/desktop'
import type { DayFlowView } from '@shared/dayflow'
import type { OnboardingView } from '@shared/release'
import { SCENES, type HomeMedia, type MediaDirStatus, type PlayerCommand, type PlayerDebugAction, type PlayerStatus, type SceneId, type StartedReport } from '@shared/player'

/** 桌面窗口（12 号）给 IPC 的几个口子 */
export interface DesktopIpc {
  hello(): { layout: DesktopLayout; play: PlayState; visible: boolean }
  stats(s: DesktopStats): void
  openMain(path: string): void
  probeView(): ProbeView | null
  probeAnswer(stepId: string, answer: ProbeAnswer): void
  /** 14 号：浮层、卡片的角 */
  popup(req: PopupRequest, anchor: PopupAnchor): void
  cards(patch: { corner?: CardCorner; collapsed?: boolean }): void
  popupGet(): PopupRequest | null
  popupResize(height: number): void
  popupDone(result: PopupClosed['result']): void
}

/** 桌面播放器与视频目录（13 号）给 IPC 的口子 */
export interface PlayerIpc {
  hello(): PlayerCommand[]
  started(r: StartedReport): void
  status(): PlayerStatus
  debug(a: PlayerDebugAction): void
  exportReport(): string | null
  home(): HomeMedia | null
  mediaStatus(): MediaDirStatus[]
  chooseDir(scene: SceneId): Promise<MediaDirStatus[]>
  resetDir(scene: SceneId): MediaDirStatus[]
}

export interface IpcContext {
  db: Db
  dbPath: string
  logDir: string
  log: Logger
  ocr: OcrBridge
  todo: TodoService
  reschedule: RescheduleService
  reminders: ReminderService
  importer: ImportService
  chat: ChatService
  models: ModelService
  /** 记忆（11 号） */
  memory: MemoryService
  /** 记忆测试（开发版才有，结果写 evidence/memory/real_run.json） */
  memcheck?: (() => Promise<MemcheckReport>) | null
  /** 开发时渲染进程的地址（electron-vite 的开发服务器）；打包后是 undefined */
  devUrl: string | undefined
  /** 桌面窗口（12 号）；启动验证模式下没有 */
  desktop: DesktopIpc | null
  /** 播放器与视频目录（13 号） */
  player: PlayerIpc
  /** 一天的日程状态（14 号） */
  dayflow: { view(): DayFlowView }
  /** 首次启动向导、导出验收记录（15 号） */
  release: { onboarding(): OnboardingView; finish(skipped: boolean): OnboardingView; exportRecord(note: string | null): Promise<string> }
}

const MAX_KEY_LENGTH = 100

function fromOurWindow(event: IpcMainInvokeEvent, devUrl: string | undefined): boolean {
  const url = event.senderFrame?.url ?? ''
  if (url.startsWith('file://')) return true
  return devUrl !== undefined && url.startsWith(devUrl)
}

export function registerIpc(ctx: IpcContext): void {
  function handle<C extends IpcChannel>(
    channel: C,
    fn: (...args: IpcInvokeMap[C]['args']) => IpcInvokeMap[C]['result'] | Promise<IpcInvokeMap[C]['result']>,
  ) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!fromOurWindow(event, ctx.devUrl)) {
        ctx.log.warn('ipc', '拒绝了一个不是自己窗口发来的调用', { channel })
        throw new Error('不允许的调用来源')
      }
      return fn(...(args as IpcInvokeMap[C]['args']))
    })
  }

  handle('diag:get', () => ({
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`,
    dbVersion: ctx.db.version(),
    dbPath: ctx.dbPath,
    logDir: ctx.logDir,
    ocr: ctx.ocr.status(),
  }))

  handle('ocr:ping', async () => {
    const t0 = performance.now()
    try {
      // 服务停着（比如启动时没找到 Python，用户后来装好了）就先试着拉起来
      await ctx.ocr.start()
      const echo = '你好'
      const r = await ctx.ocr.request<{ pong: boolean; echo: string }>('ping', { echo }, 5_000)
      const ok = r.pong === true && r.echo === echo
      return { ok, ms: Math.round(performance.now() - t0), error: ok ? null : '服务回的内容不对' }
    } catch (e) {
      return {
        ok: false,
        ms: Math.round(performance.now() - t0),
        error: e instanceof Error ? e.message : String(e),
      }
    }
  })

  handle('settings:get', (key) => {
    checkKey(key)
    return getSetting(ctx.db, key)
  })

  handle('settings:set', (key, value) => {
    checkKey(key)
    setSetting(ctx.db, key, value)
    // 只记是哪一项，不记值
    ctx.log.info('settings', '设置已保存', { name: key })
  })

  handle('appearance:set', (value) => {
    const appearance = normalizeAppearance(value)
    setSetting(ctx.db, APPEARANCE_KEY, appearance)
    // 系统画的部分（标题栏、右键菜单、原生控件）跟着换
    nativeTheme.themeSource = appearance.theme
    return appearance
  })

  // —— 课表（2 号分支）。只记做了什么和条数，课程名、教室这些不进日志 ——
  handle('timetable:get', () => getTimetable(ctx.db))

  handle('timetable:saveCourse', (input) => {
    const course = saveCourse(ctx.db, input)
    ctx.log.info('timetable', input.id === undefined ? '新建了一门课' : '改了一门课', {
      id: course.id,
      slots: course.slots.length,
    })
    ctx.todo.replan('timetable')
    return course
  })

  handle('timetable:deleteCourse', (id) => {
    const removed = deleteCourse(ctx.db, id)
    ctx.log.info('timetable', removed ? '删了一门课' : '要删的课已经不在了', { id })
    if (removed) ctx.todo.replan('timetable')
  })

  handle('timetable:day', (date) => getDay(ctx.db, date))

  handle('term:set', (input) => {
    const monday = setTerm(ctx.db, input)
    ctx.log.info('timetable', '学期已设置', { week1Monday: monday })
    ctx.todo.replan('term')
    return monday
  })

  handle('periods:set', (input) => {
    const rows = setPeriods(ctx.db, input)
    ctx.log.info('timetable', '节次已保存', { count: rows.length })
    ctx.todo.replan('periods')
    return rows
  })

  // —— 课表导入（8 号分支）。日志在 ImportService 里记，只有方法、条数、耗时 ——
  handle('import:pickImage', async () => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const opts = {
      title: '选择课表图片',
      properties: ['openFile' as const],
      filters: [{ name: '图片', extensions: IMAGE_TYPES.map((e) => e.slice(1)) }],
    }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
  })
  handle('import:recognize', (input) => ctx.importer.recognize(input))
  handle('import:warmup', async () => {
    try {
      await ctx.ocr.start()
      await ctx.ocr.request('timetable.warmup', {}, 60_000)
      return true
    } catch {
      return false
    }
  })
  handle('import:preview', (courses, mode) => ctx.importer.preview(courses, mode).summary)
  handle('import:save', (sessionId, courses, mode) => ctx.importer.save(sessionId, courses, mode))
  handle('import:discard', (sessionId) => ctx.importer.discard(sessionId))
  handle('import:aiRecognize', (sessionId, consent) => ctx.importer.aiRecognize(sessionId, consent))
  handle('import:getConfig', () => ctx.importer.getConfig())
  handle('import:setConfig', (patch) => ctx.importer.setConfig(patch))

  // 调课（3 号分支）的加、撤销走下面的重排确认（6 号分支）：课变了可能挪动已有安排，要先出方案（开题 4.6）

  // —— 今日待办与作息（5 号分支）。日志在 TodoService 里记，只有动作和 id ——
  handle('todo:today', () => ctx.todo.today())
  handle('todo:tasks', () => ctx.todo.tasks())
  handle('todo:saveTask', (input) => ctx.todo.saveTask(input))
  handle('todo:deleteTask', (id) => ctx.todo.deleteTask(id))
  handle('todo:check', (id) => ctx.todo.check(id))
  handle('todo:uncheck', (id) => ctx.todo.uncheck(id))
  handle('todo:skip', (id) => ctx.todo.skip(id))
  handle('todo:finish', (taskId, answer) => ctx.todo.finish(taskId, answer))
  handle('schedule:get', () => ctx.todo.scheduleSettings())
  handle('schedule:setConfig', (patch) => ctx.todo.setConfig(patch))
  handle('schedule:saveRoutine', (input) => ctx.todo.saveRoutine(input))
  handle('schedule:deleteRoutine', (id) => ctx.todo.deleteRoutine(id))

  // —— 重排确认（6 号分支）。日志在 RescheduleService 里记，只有动作、id 和条数 ——
  handle('reschedule:propose', (change) => ctx.reschedule.propose(change, { origin: 'manual' }))
  handle('reschedule:confirm', (id) => ctx.reschedule.confirm(id))
  handle('reschedule:keep', (id) => ctx.reschedule.keep(id))
  handle('reschedule:discard', (id) => {
    ctx.reschedule.discard(id)
  })
  handle('event:list', (range) => listEvents(ctx.db, { from: range?.from, to: range?.to }))

  // —— 提醒（7 号分支）。日志在 ReminderService 里记，只有种类和 id ——
  handle('reminders:list', () => ctx.reminders.list())
  handle('reminders:ack', (id) => ctx.reminders.ack(id))
  handle('reminders:snooze', (taskId, until) => ctx.reminders.snooze(taskId, until))
  handle('reminders:getSettings', () => ctx.reminders.settings())
  handle('reminders:setConfig', (patch) => {
    const config = ctx.reminders.setConfig(patch)
    // 提前量、开关改了：马上按新设置看一眼
    ctx.reminders.tick()
    return config
  })
  handle('reminders:testNotify', () => ctx.reminders.testNotify())

  // —— 聊天与模型（9 号分支）。聊天内容、密钥都不进日志；模型调用那一行由 LlmClient 记 ——
  handle('chat:history', (opts) => ctx.chat.history({ before: opts?.before, limit: opts?.limit }))
  handle('chat:send', (text) => ctx.chat.send(text))
  handle('chat:stop', (turnId) => ctx.chat.stop(turnId))
  handle('chat:card', (cardId, action) => ctx.chat.card(cardId, action))
  handle('model:getConfig', () => ctx.models.view())
  handle('model:setConfig', (config) => ctx.models.setConfig(config))
  handle('model:setKey', (provider, key) => ctx.models.setKey(provider, key))
  handle('model:clearKey', (provider) => ctx.models.clearKey(provider))
  handle('model:test', (provider) => ctx.models.test(provider))
  handle('model:latency', () => ctx.models.latency())
  handle('model:toolcheck', () => ctx.models.toolcheck())
  const personaView = (): PersonaView => ({
    current: ctx.chat.currentPersona(),
    list: PERSONA_IDS.map((id) => ({ id, name: PERSONAS[id].name, intro: PERSONAS[id].intro })),
    memory: ctx.memory.status(),
    memcheckTest: !!ctx.memcheck,
  })
  handle('persona:get', () => personaView())
  handle('persona:set', (id) => {
    ctx.chat.setPersona(id)
    return personaView()
  })
  handle('memory:clearAll', () => ctx.memory.clearAll())
  // 桌面窗口（12 号）
  const noDesktop = () => new Error('桌面窗口没有启动')
  handle('desktop:hello', () => {
    if (!ctx.desktop) throw noDesktop()
    return ctx.desktop.hello()
  })
  handle('desktop:stats', (stats) => ctx.desktop?.stats(stats))
  handle('desktop:openMain', (path) => {
    if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) throw new Error('只能打开应用内的页面')
    ctx.desktop?.openMain(path)
  })
  // 14 号：浮层、卡片
  const POPUP_KINDS = ['finish', 'reschedule', 'chat']
  handle('desktop:popup', (req, anchor) => {
    if (!req || typeof req !== 'object' || !POPUP_KINDS.includes(req.kind)) throw new Error('参数不对')
    if (!anchor || typeof anchor !== 'object' || ![anchor.x, anchor.y, anchor.width, anchor.height].every((n) => typeof n === 'number' && Number.isFinite(n))) throw new Error('参数不对')
    if (!ctx.desktop) throw noDesktop()
    ctx.desktop.popup(req, anchor)
  })
  handle('desktop:cards', (patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('参数不对')
    const p: { corner?: CardCorner; collapsed?: boolean } = {}
    if (patch.corner !== undefined) {
      if (!(CARD_CORNERS as readonly unknown[]).includes(patch.corner)) throw new Error('没有这个角')
      p.corner = patch.corner
    }
    if (patch.collapsed !== undefined) p.collapsed = patch.collapsed === true
    ctx.desktop?.cards(p)
  })
  handle('popup:get', () => ctx.desktop?.popupGet() ?? null)
  handle('popup:resize', (h) => {
    if (typeof h === 'number' && Number.isFinite(h)) ctx.desktop?.popupResize(h)
  })
  handle('popup:done', (r) => {
    if (!['applied', 'kept', 'discarded', 'closed'].includes(r)) throw new Error('参数不对')
    ctx.desktop?.popupDone(r)
  })
  handle('dayflow:get', () => ctx.dayflow.view())

  // —— 交付（15 号）：首次启动向导、导出验收记录 ——
  handle('onboarding:get', () => ctx.release.onboarding())
  handle('onboarding:finish', (skipped) => ctx.release.finish(skipped === true))
  handle('release:exportRecord', (note) => ctx.release.exportRecord(typeof note === 'string' ? note.slice(0, 40) : null))
  handle('probe:get', () => ctx.desktop?.probeView() ?? null)
  handle('probe:answer', (stepId, answer) => ctx.desktop?.probeAnswer(stepId, answer))
  // 桌面播放器（13 号）
  const scene = (v: unknown): SceneId => {
    if (!(SCENES as readonly unknown[]).includes(v)) throw new Error('没有这个场景')
    return v as SceneId
  }
  handle('player:hello', () => ctx.player.hello())
  handle('player:started', (r) => {
    if (!r || typeof r !== 'object' || typeof r.seq !== 'number') throw new Error('参数不对')
    ctx.player.started(r)
  })
  handle('player:status', () => ctx.player.status())
  handle('player:debug', (a) => {
    if (!a || typeof a !== 'object' || typeof a.kind !== 'string') throw new Error('参数不对')
    ctx.player.debug(a)
  })
  handle('player:export', () => ctx.player.exportReport())
  handle('player:home', () => ctx.player.home())
  handle('media:status', () => ctx.player.mediaStatus())
  handle('media:choose', (s) => ctx.player.chooseDir(scene(s)))
  handle('media:reset', (s) => ctx.player.resetDir(scene(s)))
  handle('memory:memcheck', () => {
    if (!ctx.memcheck) throw new Error('记忆测试只在开发版里能用')
    return ctx.memcheck()
  })
}

function checkKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) {
    throw new Error('设置项的名字不合法')
  }
}
