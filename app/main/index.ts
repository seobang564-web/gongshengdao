/**
 * 主进程入口：按顺序把日志、数据库、事件总线、识别服务、IPC、窗口建起来。
 *
 * 环境变量
 *   GSD_USER_DATA   数据目录（数据库、日志）；不设就用系统给应用的目录。开发和验证时用它避开正式数据
 *   GSD_PYTHON      Python 解释器路径；不设就按 ocr-python.ts 的顺序找（仓库 .venv → 系统 python3 / python）
 *   GSD_SMOKE=1     启动验证模式：自动检查一遍后退出，见 smoke.ts
 *
 * 现在只有一个主窗口（我的岛屿、今日待办、课程表、设置，右边带聊天面板）。桌面场景窗口、托盘是 18 号分支。
 */
import { app, BrowserWindow, dialog, nativeTheme, net, Notification, powerMonitor, safeStorage, shell } from 'electron'
import { join } from 'node:path'
import { APPEARANCE_KEY, normalizeAppearance } from '@shared/appearance'
import { CHAT_STREAM_CHANNEL, EVENT_CHANNEL, NAVIGATE_CHANNEL } from '@shared/ipc'
import type { ChatStreamEvent } from '@shared/chat'
import { openAndMigrate, type Db } from './db'
import { getSetting } from './db/settings'
import { EventBus } from './events'
import { registerIpc } from './ipc'
import { createLogger, type Logger } from './log/logger'
import { OcrBridge } from './ocr-bridge'
import { devPython } from './ocr-python'
import { ImportService, RECOGNIZE_TIMEOUT_MS } from './timetable-import'
import { runSmoke } from './smoke'
import { ReminderService, type Notify } from './reminders'
import { RescheduleService } from './reschedule'
import { TodoService } from './todo'
import { ChatService } from './chat'
import { ChatTools } from './chat-tools'
import { LlmClient } from './llm/client'
import { KeyStore } from './llm/keys'
import { ModelService, readModelConfig } from './llm/models'
import { makeVlm } from './llm/vlm'
import type { LlmOverride } from './smoke'

const SMOKE = process.env.GSD_SMOKE === '1'
const DEV_URL = process.env.ELECTRON_RENDERER_URL

if (process.env.GSD_USER_DATA) app.setPath('userData', process.env.GSD_USER_DATA)
// 启动验证时窗口常常在别的窗口后面，Chromium 会停掉被挡住的窗口的重绘，截图就停在第一帧
if (SMOKE) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

let log: Logger | undefined
let db: Db | undefined
let ocr: OcrBridge | undefined
let mainWindow: BrowserWindow | null = null
let tickTimer: NodeJS.Timeout | undefined

/** 识别服务怎么拉起来：开发时用 Python 跑源码；打包后是安装目录里的可执行文件（25 号分支负责放进去） */
function ocrCommand(): { command: string; args: string[]; cwd: string } {
  if (app.isPackaged) {
    const dir = join(process.resourcesPath, 'ocr')
    return { command: join(dir, process.platform === 'win32' ? 'gsd-ocr.exe' : 'gsd-ocr'), args: [], cwd: dir }
  }
  const dir = join(app.getAppPath(), 'services', 'ocr')
  return { command: devPython(app.getAppPath()), args: [join(dir, 'main.py')], cwd: dir }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    // 界面按 1280×800 的内容区设计（docs 里的设计稿是 1586×992，同一个比例）
    width: 1280,
    height: 800,
    useContentSize: true,
    minWidth: 1080,
    minHeight: 660,
    title: '共生岛',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // 页面里不开 Node：只能通过 preload 暴露的 window.gsd 调主进程
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  // 页面里的链接不在应用窗口里打开：http(s) 交给系统浏览器，其他一律不理
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const own = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file://')
    if (!own) event.preventDefault()
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  if (DEV_URL) void win.loadURL(DEV_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

function boot() {
  const userData = app.getPath('userData')
  const logDir = join(userData, 'logs')
  const dbPath = join(userData, 'gongshengdao.db')

  log = createLogger({ dir: logDir, name: 'main' })
  log.info('app', '启动', {
    version: app.getVersion(),
    electron: process.versions.electron,
    platform: `${process.platform} ${process.arch}`,
    packaged: app.isPackaged,
    smoke: SMOKE,
  })

  const opened = openAndMigrate(dbPath)
  db = opened.db
  log.info('db', '数据库就绪', { path: dbPath, ...opened.result })

  // 开窗口之前就把浅色 / 深色定下来，标题栏和页面第一帧都是对的
  nativeTheme.themeSource = normalizeAppearance(getSetting(db, APPEARANCE_KEY)).theme

  const mainLog = log
  const bus = new EventBus((err, event) => mainLog.error('event', '订阅者处理事件时出错', { type: event.type, err }))
  // 所有事件广播给所有窗口；日志里只记是哪种事件
  bus.onAny((event) => {
    mainLog.info('event', '事件', { type: event.type })
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(EVENT_CHANNEL, event)
    }
  })

  ocr = new OcrBridge({ ...ocrCommand(), log: createLogger({ dir: logDir, name: 'ocr' }) })
  // 不等它：识别服务起不来，课表、待办照样能用（SPEC-0-4 的思路），原因会显示在诊断页
  ocr.start().catch((e: Error) => mainLog.error('ocr', '识别服务没有启动', { reason: e.message }))

  // 今日待办（5 号分支）：启动时重排一次（只动当前时刻之后）；之后每分钟看一眼，跨天再重排——
  // 只有每日必做的时候排程只排到今天，不重排第二天就没有它的阶段。全在本机，不联网（SPEC-0-4）
  const todo = new TodoService({ db, emit: (e) => bus.emit(e), log: mainLog })
  try {
    todo.replan('startup')
  } catch (e) {
    mainLog.error('todo', '启动时重排失败', { err: e instanceof Error ? e : new Error(String(e)) })
  }

  // 提醒（7 号分支）：截止风险同时发系统通知，其他提醒只在应用里显示（开题 5.7）。点通知打开今日待办
  const notify: Notify = ({ title, body }) => {
    if (!Notification.isSupported()) return false
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => {
      const win = mainWindow ?? (mainWindow = createMainWindow())
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      win.webContents.send(NAVIGATE_CHANNEL, '/todo')
    })
    n.show()
    return true
  }
  const reminders = new ReminderService({ db, todo, emit: (e) => bus.emit(e), notify, log: mainLog })

  // 每 30 秒看一眼：先看跨天要不要重排（5 号），再看有没有到点的提醒；启动、睡眠唤醒、解锁时马上看一次。
  // 提醒按「现在的状态」算，过期的不补发，所以电脑睡着错过的不会一下子补出一堆
  const tick = (why: string) => {
    try {
      todo.tick()
    } catch (e) {
      mainLog.error('todo', '跨天重排失败', { err: e instanceof Error ? e : new Error(String(e)) })
    }
    try {
      reminders.tick()
    } catch (e) {
      mainLog.error('reminders', '检查提醒失败', { why, err: e instanceof Error ? e : new Error(String(e)) })
    }
  }
  tickTimer = setInterval(() => tick('timer'), 30_000)
  powerMonitor.on('resume', () => tick('resume'))
  powerMonitor.on('unlock-screen', () => tick('unlock'))

  const reschedule = new RescheduleService({ db, todo, log: mainLog })

  // 课表导入（8 号分支）：识别服务切格 + OCR，主进程解析成草稿；临时目录在 userData/import，启动时清掉上次的
  const bridge = ocr
  const importer = new ImportService({
    db,
    dir: join(userData, 'import'),
    recognize: async (params) => {
      await bridge.start()
      return bridge.request('timetable.recognize', params, RECOGNIZE_TIMEOUT_MS)
    },
    afterSave: () => todo.replan('timetable_import'),
    log: mainLog,
  })
  try {
    importer.cleanupAll()
  } catch (e) {
    mainLog.warn('import', '清理导入临时目录失败', { err: e instanceof Error ? e : new Error(String(e)) })
  }

  // 模型调用层与聊天（9 号分支）：密钥用 safeStorage 加密存在 userData/model-keys.json，只给模型调用层发请求时用。
  // 启动验证（smoke）时换成本机的假接口和假密钥（llmOverride），不碰真密钥、不连外网
  const llmLog = createLogger({ dir: logDir, name: 'llm' })
  const keys = new KeyStore({
    file: join(userData, 'model-keys.json'),
    cipher: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (data) => safeStorage.decryptString(data),
    },
    log: mainLog,
  })
  const llmOverride: LlmOverride = { config: null, keys: null }
  const mainDb = db
  const llm = new LlmClient({
    getConfig: () => (SMOKE && llmOverride.config) || readModelConfig(mainDb),
    getKey: (p) => (SMOKE && llmOverride.keys ? (llmOverride.keys[p] ?? null) : keys.get(p)),
    // Electron 的 net.fetch 走 Chromium 的网络栈，跟着系统代理
    fetch: net.fetch.bind(net) as unknown as typeof fetch,
    log: llmLog,
  })
  const broadcastChat = (e: ChatStreamEvent) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CHAT_STREAM_CHANNEL, e)
    }
  }
  // 课表 AI 核验：填了通义千问密钥才接上（ImportService 自己再查用户同意没有）
  const vlm = makeVlm(llm)
  const refreshVlm = () => importer.setVlm(llm.hasKey('qwen') ? vlm : null)
  refreshVlm()
  // 聊天工具（10 号分支）：查和改日程都接到 TodoService / RescheduleService 上；改了就让页面重读待办、课表
  const chatTools = new ChatTools({ db, todo, reschedule, log: mainLog, onChanged: (scopes) => broadcastChat({ kind: 'changed', scopes }) })
  const chat = new ChatService({ db, llm, todo, tools: chatTools, push: broadcastChat, log: mainLog })
  const models = new ModelService({
    db,
    keys,
    llm,
    onKeysChanged: refreshVlm,
    // 开发版把首字耗时测试的结果直接写进仓库的 evidence/chat/
    latencyFile: app.isPackaged ? null : join(app.getAppPath(), 'evidence', 'chat', 'latency.json'),
    onLatencyProgress: (done, total, lastMs) => broadcastChat({ kind: 'latency', done, total, lastMs }),
    // 工具调用话术测试（10 号）：同样只在开发版，结果写 evidence/chat_tools/real_run.json
    toolcheckFile: app.isPackaged ? null : join(app.getAppPath(), 'evidence', 'chat_tools', 'real_run.json'),
    onToolcheckProgress: (done, total) => broadcastChat({ kind: 'toolcheck', done, total }),
    log: mainLog,
  })

  registerIpc({ db, dbPath, logDir, log, ocr, todo, reschedule, reminders, importer, chat, models, devUrl: DEV_URL })
  mainWindow = createMainWindow()
  // 启动验证时不在这里看：smoke 自己拨好数据再调 tick，免得开发机上的真提醒混进来
  if (!SMOKE) tick('startup')

  if (SMOKE) {
    void runSmoke({
      win: mainWindow,
      db,
      bus,
      ocr,
      log,
      todo,
      reschedule,
      reminders,
      importer,
      chat,
      llmOverride,
      refreshVlm,
      logDir,
    })
  }
}

// 同一时间只开一个实例：两个实例同时写一个数据库、各拉一个识别服务，都会出问题
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app
    .whenReady()
    .then(boot)
    .catch((e: unknown) => {
      // 数据库打不开、迁移失败这类问题：告诉用户原因然后退出，不带着半个状态继续跑
      const err = e instanceof Error ? e : new Error(String(e))
      log?.error('app', '启动失败', { err })
      if (SMOKE) console.error(err.stack ?? err.message)
      else dialog.showErrorBox('共生岛启动失败', err.message)
      app.exit(1)
    })

  // 托盘还没做（18 号分支），所以窗口全关了就退出
  app.on('window-all-closed', () => app.quit())
  app.on('activate', () => {
    if (app.isReady() && !mainWindow && db) mainWindow = createMainWindow()
  })

  let quitting = false
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    log?.info('app', '退出')
    clearInterval(tickTimer)
    // 先停识别服务再关数据库；停服务最多等 2 秒
    const stopped = ocr ? ocr.stop().catch(() => {}) : Promise.resolve()
    void stopped.then(() => {
      try {
        db?.close()
      } catch {
        // 已经关过了
      }
      app.quit()
    })
  })
}

process.on('uncaughtException', (err) => {
  log?.error('app', '未捕获的异常', { err })
})
process.on('unhandledRejection', (reason) => {
  log?.error('app', '未处理的 Promise 拒绝', { err: reason instanceof Error ? reason : new Error(String(reason)) })
})
