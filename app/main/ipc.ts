/**
 * 注册渲染进程能调的 IPC 通道（通道表在 app/shared/ipc.ts）。
 * 只接受自己窗口发来的调用：页面是本地文件（或开发时的本地开发服务器），别的来源一律拒绝。
 */
import { app, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron'
import { APPEARANCE_KEY, normalizeAppearance } from '@shared/appearance'
import type { IpcChannel, IpcInvokeMap } from '@shared/ipc'
import type { Db } from './db'
import { getSetting, setSetting } from './db/settings'
import { deleteCourse, getDay, getTimetable, saveCourse, setPeriods, setTerm } from './db/timetable'
import { addOverride, removeOverride } from './db/overrides'
import type { Logger } from './log/logger'
import type { OcrBridge } from './ocr-bridge'
import type { TodoService } from './todo'

export interface IpcContext {
  db: Db
  dbPath: string
  logDir: string
  log: Logger
  ocr: OcrBridge
  todo: TodoService
  /** 开发时渲染进程的地址（electron-vite 的开发服务器）；打包后是 undefined */
  devUrl: string | undefined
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

  // —— 调课（3 号分支）。同样只记动作和 id，不记课程名、教室、备注 ——
  handle('override:add', (input) => {
    const { override, plan } = addOverride(ctx.db, input, { origin: 'manual' })
    ctx.log.info('override', '加了一条调课', { id: override.id, action: override.action, clashes: plan.clashes.length })
    // 课变了，阶段可能落进上课时间：先直接重排；6 号分支再把调课引起的挪动改成「确认才生效」（开题 4.6）
    ctx.todo.replan('override')
    return { override, clashes: plan.clashes }
  })

  handle('override:remove', (id) => {
    const removed = removeOverride(ctx.db, id)
    ctx.log.info('override', removed ? '撤销了一条调课' : '要撤销的调课已经不在了', { id })
    if (removed) ctx.todo.replan('override')
    return removed
  })

  // —— 今日待办与作息（5 号分支）。日志在 TodoService 里记，只有动作和 id ——
  handle('todo:today', () => ctx.todo.today())
  handle('todo:tasks', () => ctx.todo.tasks())
  handle('todo:saveTask', (input) => ctx.todo.saveTask(input))
  handle('todo:deleteTask', (id) => ctx.todo.deleteTask(id))
  handle('todo:check', (id) => ctx.todo.check(id))
  handle('todo:uncheck', (id) => ctx.todo.uncheck(id))
  handle('todo:skip', (id) => ctx.todo.skip(id))
  handle('todo:finish', (taskId, answer) => ctx.todo.finish(taskId, answer))
  handle('todo:acceptReduction', (r) => ctx.todo.acceptReduction(r))
  handle('schedule:get', () => ctx.todo.scheduleSettings())
  handle('schedule:setConfig', (patch) => ctx.todo.setConfig(patch))
  handle('schedule:saveRoutine', (input) => ctx.todo.saveRoutine(input))
  handle('schedule:deleteRoutine', (id) => ctx.todo.deleteRoutine(id))
}

function checkKey(key: unknown): asserts key is string {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) {
    throw new Error('设置项的名字不合法')
  }
}
