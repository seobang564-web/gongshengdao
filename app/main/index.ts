/**
 * 主进程入口：按顺序把日志、数据库、事件总线、识别服务、IPC、窗口建起来。
 *
 * 环境变量
 *   GSD_USER_DATA   数据目录（数据库、日志）；不设就用系统给应用的目录。开发和验证时用它避开正式数据
 *   GSD_PYTHON      Python 解释器路径；不设就按 ocr-python.ts 的顺序找（仓库 .venv → 系统 python3 / python）
 *   GSD_SMOKE=1     启动验证模式：自动检查一遍后退出，见 smoke.ts
 *   GSD_PROBE=1 或命令行 --desktop-probe   桌面层实机验证工具（ADR-008 清单），见 desktop/probe.ts
 *   GSD_DESKTOP、GSD_FORWARD、GSD_MEDIA_DIR、GSD_DESKTOP_DEBUG   桌面窗口，见 desktop/index.ts
 *   GSD_PLAYER_ACCEPTANCE=<目录>   播放器自动验收（13 号）：只开桌面窗口，等第一段播起来后按原速跑一遍 acceptance.ts，结果写到这个目录后退出
 *                   （npm run evidence:player -- --real）
 *   GSD_WATCHDOG=0|1   关掉 / 在非壁纸模式下也打开看门狗（desktop/relaunch.ts）；GSD_RELAUNCH_HISTORY 是看门狗自己传的
 *   GSD_RECORD_DIR  「导出验收记录」写到哪（15 号）；不设：打包版写桌面「共生岛验收记录」，开发版写 userData/records
 *   --log-net-log=<文件>  Chromium 自带的网络日志（15 号 Windows 抓包，scripts/win/5-netcapture.bat 用；默认模式不含请求体和认证头）
 *
 * 两类窗口：主窗口（我的岛屿、今日待办、课程表、设置，右边带聊天面板），和桌面窗口（12 号：岛屿画面 + 今日待办卡，
 * Windows 嵌进壁纸层、Mac 在桌面层级、开发时是普通窗口）。有托盘，关掉主窗口不退出。
 */
import { app, BrowserWindow, dialog, nativeTheme, net, Notification, powerMonitor, safeStorage, session, shell } from 'electron'
import type { MessageBoxOptions } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, release as osRelease, version as osVersion } from 'node:os'
import { dirname, join } from 'node:path'
import { APPEARANCE_KEY, normalizeAppearance } from '@shared/appearance'
import { CHAT_STREAM_CHANNEL, EVENT_CHANNEL, NAVIGATE_CHANNEL } from '@shared/ipc'
import { PROVIDER_NAMES, modelOrigins, originOf, type ChatStreamEvent } from '@shared/chat'
import { openAndMigrate, type Db } from './db'
import { getSetting, setSetting } from './db/settings'
import { EventBus } from './events'
import { registerIpc } from './ipc'
import { isFileIn, isOwnPage } from './own-page'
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
import { EMBED_MODEL, OcrEmbedder, devEmbedModelDir } from './embedder'
import { MemoryService } from './memory'
import { ProactiveService } from './proactive'
import { runMemcheck } from './memcheck'
import { LlmClient } from './llm/client'
import { KeyStore } from './llm/keys'
import { ModelService, readModelConfig } from './llm/models'
import { makeVlm } from './llm/vlm'
import type { LlmOverride } from './smoke'
import { DesktopService, handleMediaProtocol, prepareDesktopSwitches } from './desktop'
import { MediaLibrary, mediaUrl } from './player/media'
import { PlayerService } from './player/service'
import { DayFlowService, timetableTouched } from './dayflow'
import { PlayerAcceptance } from './player/acceptance'
import { MEDIA_CONFIG_KEY, normalizeMediaConfig, SCENE_TEXT, type SceneId } from '@shared/player'
import { clockMin } from '@shared/schedule/free'
import { getScheduleConfig } from './db/schedule'
import { DesktopProbe } from './desktop/probe'
import { relaunchHistory, startWatchdog, type WatchdogHandle } from './desktop/relaunch'
import { ReleaseService } from './release'
import { quitHandler } from './quit'
import { APP_ID } from '@shared/release'
import { desktopModeFor, type PopupAnchor, type PopupClosed, type PopupRequest } from '@shared/desktop'

const SMOKE = process.env.GSD_SMOKE === '1'
const PROBE = !SMOKE && (process.env.GSD_PROBE === '1' || process.argv.includes('--desktop-probe'))
/** 播放器自动验收：环境变量给目录，或命令行 --player-acceptance（Windows 测试包的 4-player-acceptance.bat，结果写到桌面「共生岛播放器验证」） */
const ACCEPTANCE_DIR =
  SMOKE || PROBE
    ? null
    : (process.env.GSD_PLAYER_ACCEPTANCE ?? (process.argv.includes('--player-acceptance') ? join(app.getPath('desktop'), '共生岛播放器验证') : null))
const DEV_URL = process.env.ELECTRON_RENDERER_URL
const PRELOAD = join(__dirname, '../preload/index.js')
/** 页面文件所在的目录；页面只能读这里面的本机文件（own-page.ts） */
const RENDERER_DIR = join(__dirname, '../renderer')

if (process.env.GSD_USER_DATA) app.setPath('userData', process.env.GSD_USER_DATA)
// Windows 系统通知认 AppUserModelID：和安装包（electron-builder.yml 的 appId）、开始菜单快捷方式是同一个，通知才显示「共生岛」（15 号）
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
// 启动验证时窗口常常在别的窗口后面，Chromium 会停掉被挡住的窗口的重绘，截图就停在第一帧
if (SMOKE) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}
// 桌面窗口（12 号）：gsd-media 协议、Windows 上关掉 Chromium 自己的遮挡判断——都要在 ready 之前
prepareDesktopSwitches()

let log: Logger | undefined
let db: Db | undefined
let ocr: OcrBridge | undefined
let mainWindow: BrowserWindow | null = null
let tickTimer: NodeJS.Timeout | undefined
let desktop: DesktopService | null = null
let watchdog: WatchdogHandle | null = null

/**
 * 看门狗（12 号，desktop/relaunch.ts）：贴在 Windows 壁纸层时，资源管理器重启会把我们一起带崩，崩了由它重新拉起。
 * GSD_WATCHDOG=0 关掉；=1 在别的模式下也开（Mac 上测它用）。
 */
function startWatchdogIfNeeded(mode: string, l: Logger) {
  const history = relaunchHistory(process.env)
  if (history.length) l.warn('app', '上次没有正常退出，看门狗重新启动了应用', { relaunches: history.length })
  const flag = process.env.GSD_WATCHDOG
  if (flag === '0' || watchdog || !(mode === 'wallpaper' || flag === '1')) return
  try {
    watchdog = startWatchdog({ script: join(__dirname, 'watchdog.js'), execPath: process.execPath, args: process.argv.slice(1), cwd: process.cwd(), env: process.env })
    l.info('app', '看门狗', { pid: watchdog.pid ?? null })
  } catch (e) {
    l.warn('app', '看门狗没有启动', { err: e instanceof Error ? e : new Error(String(e)) })
  }
}

/** 识别服务怎么拉起来：开发时用 Python 跑源码；打包后是安装目录里的可执行文件（25 号分支负责放进去） */
function ocrCommand(): { command: string; args: string[]; cwd: string } {
  if (app.isPackaged) {
    const dir = join(process.resourcesPath, 'ocr')
    return { command: join(dir, process.platform === 'win32' ? 'gsd-ocr.exe' : 'gsd-ocr'), args: [], cwd: dir }
  }
  const dir = join(app.getAppPath(), 'services', 'ocr')
  return { command: devPython(app.getAppPath()), args: [join(dir, 'main.py')], cwd: dir }
}

/** 新窗口的共同设置：不开新窗口、只许在自己的页面里跳，然后加载 route 这一页 */
function prepareWindow(win: BrowserWindow, route: string) {
  // 页面里没有网页链接，所以新窗口一律不开，地址也不交给系统浏览器：
  // 地址里可以带数据，交出去就等于把数据送到外面（12-22；以后真要放链接，在主进程里按固定的名单放行）
  win.webContents.setWindowOpenHandler(() => {
    log?.warn('page', '拦下了页面打开新窗口的请求')
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!isOwnPage(RENDERER_DIR, url, DEV_URL)) event.preventDefault()
  })
  const hash = route === '/' ? '' : route
  if (DEV_URL) void win.loadURL(hash ? `${DEV_URL}#${hash}` : DEV_URL)
  else void win.loadFile(join(RENDERER_DIR, 'index.html'), hash ? { hash } : undefined)
}

/** 打开主窗口并跳到某一页（托盘、桌面卡片、全局快捷键、点系统通知都走这里） */
function openMain(path: string) {
  let win = mainWindow
  if (!win || win.isDestroyed()) {
    win = mainWindow = createMainWindow(path)
  } else {
    win.webContents.send(NAVIGATE_CHANNEL, path)
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  if (process.platform === 'darwin') app.focus({ steal: true })
}

function createMainWindow(route = '/'): BrowserWindow {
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
      preload: PRELOAD,
      spellcheck: false,
      // 页面里不开 Node：只能通过 preload 暴露的 window.gsd 调主进程
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  prepareWindow(win, route)
  return win
}

function boot() {
  // 关掉拼写检查：开着时 Chromium 第一次启动会去 redirector.gvt1.com 下载英文字典（Windows 1754 抓包看到的），
  // 我们不需要它，而且承诺过除了两家模型接口不连别的地方（SPEC-0-3）；各窗口的 webPreferences 也都写了 spellcheck: false
  session.defaultSession.setSpellCheckerEnabled(false)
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
  // 页面用 file:// 打开，Electron 默认让它读本机任意文件；这里只放行页面目录里的（own-page.ts）
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['file:///*'] }, (request, done) => {
    const ok = isFileIn(RENDERER_DIR, request.url)
    if (!ok) mainLog.warn('page', '拦下了页面读本机其他文件的请求', { type: request.resourceType })
    done({ cancel: !ok })
  })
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
  // 聊天流也用来告诉所有窗口「数据改了，重读」（changed）
  const broadcastChat = (e: ChatStreamEvent) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CHAT_STREAM_CHANNEL, e)
    }
  }
  // 每次重排写库后通知所有窗口重读待办：主窗口里改了，桌面窗口（没有焦点）马上跟着变
  // 14 号：待办改了（勾掉、新加、调课确认后重排）日程状态可能跟着变：写库通知以后马上重算一次
  let dayflow: DayFlowService | null = null
  const todo = new TodoService({
    db,
    emit: (e) => bus.emit(e),
    log: mainLog,
    onChange: (reason) => {
      // 课表、学期、节次、调课、导入改了也走重排：顺带让页面重读课表（14 号：桌面的晚安卡、今日课程卡没有焦点，等不到别的时机）
      broadcastChat({ kind: 'changed', scopes: timetableTouched(reason) ? ['todo', 'timetable'] : ['todo'] })
      queueMicrotask(() => dayflow?.refresh('todo'))
    },
  })
  try {
    todo.replan('startup')
  } catch (e) {
    mainLog.error('todo', '启动时重排失败', { err: e instanceof Error ? e : new Error(String(e)) })
  }

  // 提醒（7 号分支）：截止风险同时发系统通知，其他提醒只在应用里显示（开题 5.7）。点通知打开今日待办
  const notify: Notify = ({ title, body }) => {
    if (!Notification.isSupported()) return false
    const n = new Notification({ title, body, silent: false })
    n.on('click', () => openMain('/todo'))
    n.show()
    return true
  }
  const reminders = new ReminderService({ db, todo, emit: (e) => bus.emit(e), notify, log: mainLog })
  // 一天的日程状态（14 号）：变了发 schedule_state（播放器串场景、桌面页切晚安卡）
  dayflow = new DayFlowService({ db, todo, emit: (e) => bus.emit(e), log: mainLog })
  const day = dayflow

  // 记忆和主动消息（11 号）在聊天建好以后才有，先留位置给 tick 用
  let memory: MemoryService | null = null
  let proactive: ProactiveService | null = null
  // 用户在不在（11 号的关心类主动消息用）：桌面露着且最近 5 分钟动过键盘鼠标（12 号），或者主窗口在前台
  const present = () =>
    !!desktop?.present() || (!!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused())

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
    day.refresh(why)
    // 11 号：对话停了 10 分钟就整理记忆；记忆到期跟进、每天问候（启动验证时由 smoke 自己调）
    if (SMOKE) return
    try {
      memory?.tick()
      proactive?.tick(present())
    } catch (e) {
      mainLog.error('memory', '记忆 / 主动消息出错', { why, err: e instanceof Error ? e : new Error(String(e)) })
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
    // 密钥只发给保存它时的那个服务器（KeyStore 按源核对）
    getKey: (p, baseUrl) => (SMOKE && llmOverride.keys ? (llmOverride.keys[p] ?? null) : keys.get(p, originOf(baseUrl))),
    // Electron 的 net.fetch 走 Chromium 的网络栈，跟着系统代理
    fetch: net.fetch.bind(net) as unknown as typeof fetch,
    log: llmLog,
  })
  // 课表 AI 核验：填了通义千问密钥才接上（ImportService 自己再查用户同意没有）
  const vlm = makeVlm(llm)
  const refreshVlm = () => importer.setVlm(llm.hasKey('qwen') ? vlm : null)
  refreshVlm()
  // 聊天工具（10 号分支）：查和改日程都接到 TodoService / RescheduleService 上；改了就让页面重读待办、课表
  const chatTools = new ChatTools({ db, todo, reschedule, log: mainLog, onChanged: (scopes) => broadcastChat({ kind: 'changed', scopes }) })
  const chat = new ChatService({ db, llm, todo, tools: chatTools, push: broadcastChat, log: mainLog })

  // 记忆与主动消息（11 号分支）：向量化在识别服务里（bge-small-zh，本机）；模型文件开发时在仓库主目录 .models/，
  // 打包后在 resources/models/（15 号 PyInstaller 时带上）
  const embedModelDir = app.isPackaged ? join(process.resourcesPath, 'models', EMBED_MODEL) : devEmbedModelDir(app.getAppPath())
  const embedder = new OcrEmbedder({
    request: async (method, params, timeoutMs) => {
      await bridge.start()
      return bridge.request(method, params, timeoutMs)
    },
    modelDir: embedModelDir,
    log: mainLog,
  })
  memory = new MemoryService({ db, llm, embedder, log: mainLog })
  chat.setMemoryProvider((q) => memory!.retrieve(q))
  proactive = new ProactiveService({ db, chat, memory, reminders, push: broadcastChat, log: mainLog })
  reminders.setWriter(proactive.writer)
  chat.onIdle(() => void proactive?.pump())
  memory.onCleared(() => {
    chat.reset()
    proactive?.reset()
  })
  // 「回到桌面」：桌面从被挡住变成露出来（12 号，下面建桌面窗口时接上）；主窗口获得焦点也算来了
  app.on('browser-window-focus', () => {
    if (!SMOKE && !PROBE) proactive?.arrive()
  })
  let memcheckRunning = false
  const memcheckFile = app.isPackaged ? null : join(app.getAppPath(), 'evidence', 'memory', 'real_run.json')
  const memcheck = memcheckFile
    ? async () => {
        if (memcheckRunning) throw new Error('测试已经在跑了')
        memcheckRunning = true
        try {
          const report = await runMemcheck({ llm, embedder, onProgress: (done, total) => broadcastChat({ kind: 'memcheck', done, total }) })
          mkdirSync(dirname(memcheckFile), { recursive: true })
          writeFileSync(
            memcheckFile,
            JSON.stringify(
              {
                spec: 'SPEC-AI-3',
                note: '真模型跑记忆场景（计划句子在 app/main/memcheck.ts，编的）：全新内存库、可拨时钟；只有编号、日期、计数、对错，不含聊天和记忆的文字',
                ...report,
              },
              null,
              2,
            ) + '\n',
          )
          return report
        } finally {
          memcheckRunning = false
        }
      }
    : null
  const models = new ModelService({
    db,
    keys,
    llm,
    onKeysChanged: refreshVlm,
    // 接口地址要换到别的服务器：用系统对话框问用户（页面里的脚本点不了）。自动跑的启动验证里没有人，当作没确认
    confirmAddress: async ({ provider, to }) => {
      if (SMOKE) return false
      const options: MessageBoxOptions = {
        type: 'warning',
        buttons: ['取消', '改成这个地址'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        message: `要把${PROVIDER_NAMES[provider]}的接口地址改成这个吗？`,
        detail: `${new URL(to).href.slice(0, 200)}\n\n改了以后，聊天内容会发到这个地址。原来保存的密钥只发给原来的地址，新地址要重新填密钥。\n\n如果这不是你自己在设置里改的，请点“取消”。`,
      }
      const parent = mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : null
      const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
      return response === 1
    },
    // 开发版把首字耗时测试的结果直接写进仓库的 evidence/chat/
    latencyFile: app.isPackaged ? null : join(app.getAppPath(), 'evidence', 'chat', 'latency.json'),
    onLatencyProgress: (done, total, lastMs) => broadcastChat({ kind: 'latency', done, total, lastMs }),
    // 工具调用话术测试（10 号）：同样只在开发版，结果写 evidence/chat_tools/real_run.json
    toolcheckFile: app.isPackaged ? null : join(app.getAppPath(), 'evidence', 'chat_tools', 'real_run.json'),
    onToolcheckProgress: (done, total) => broadcastChat({ kind: 'toolcheck', done, total }),
    log: mainLog,
  })

  // 桌面播放器（13 号）：视频资源库 + 状态机。事件总线上的提醒 / 完成 / 截止风险交给它；桌面页没开时它什么都不推
  const library = new MediaLibrary({
    platform: process.platform,
    home: homedir(),
    env: process.env.GSD_MEDIA_DIR,
    config: () => normalizeMediaConfig(getSetting(db!, MEDIA_CONFIG_KEY)),
  })
  handleMediaProtocol(library)
  mainLog.info('player', '视频目录', Object.fromEntries(library.statusList().map((x) => [x.scene, { ok: x.ok, source: x.source, variants: x.variants, missing: x.missing.length }])))
  const playerDebug = !app.isPackaged || process.env.GSD_DESKTOP_DEBUG === '1'
  const player = new PlayerService({
    log: mainLog,
    library,
    urlOf: mediaUrl,
    send: (cmd) => desktop?.send({ kind: 'player', cmd }),
    dayStartMin: () => {
      try {
        return clockMin(getScheduleConfig(db!).dayStart)
      } catch {
        return 7 * 60
      }
    },
    day: () => day.current(),
    forceState: (s) => day.force(s),
    debug: playerDebug,
  })
  bus.onAny((e) => player.onEvent(e))
  const playerTimer = setInterval(() => player.tick(), 5000)
  app.on('before-quit', () => clearInterval(playerTimer))
  const acceptance = new PlayerAcceptance({
    player,
    log: mainLog,
    outDir: () => ACCEPTANCE_DIR ?? (app.isPackaged ? join(app.getPath('desktop'), '共生岛播放器验证') : join(app.getAppPath(), 'evidence', 'player')),
    fileName: ACCEPTANCE_DIR ? `acceptance_${process.platform}.json` : undefined,
    perf: () => ({ mode: desktop?.mode ?? null, timeline: desktop?.monitor?.timeline ?? [] }),
    pageState: async () => desktop?.host?.window?.webContents.executeJavaScript('window.__gsdPlayer?.debugState() ?? null', true) ?? null,
    rate: Number(process.env.GSD_PLAYER_ACCEPTANCE_RATE) || undefined,
  })
  /** GSD_PLAYER_ACCEPTANCE：等第一段播起来（最多 30 秒）→ 跑一遍 → 退出 */
  const runAcceptanceAndQuit = async () => {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 30_000)
      const off = player.onStarted(() => {
        off()
        clearTimeout(t)
        resolve()
      })
    })
    const file = await acceptance.run()
    console.log(`PLAYER_ACCEPTANCE ${file ?? '没写成'}`)
    if (app.isPackaged && file) {
      // Windows 测试包：顺带导出性能记录（帧率、CPU 时间线和窗口树），打开结果文件夹
      desktop?.exportTimeline(ACCEPTANCE_DIR!)
      await shell.openPath(ACCEPTANCE_DIR!)
    }
    app.quit()
  }
  const mediaChanged = () => {
    library.reload()
    player.reloadMedia()
    desktop?.pushLayout()
    return library.statusList()
  }
  const playerIpc = {
    hello: () => player.hello(),
    started: (r: Parameters<PlayerService['started']>[0]) => player.started(r),
    status: () => player.status(),
    debug: (a: Parameters<PlayerService['debug']>[0]) => {
      if (!playerDebug && a.kind !== 'rate') throw new Error('调试面板没有打开（GSD_DESKTOP_DEBUG=1）')
      player.debug(a)
    },
    exportReport: () => {
      const dir = app.isPackaged ? join(app.getPath('desktop'), '共生岛播放器验证') : join(app.getAppPath(), 'evidence', 'player')
      mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const file = join(dir, `playback_${process.platform}_${stamp}.json`)
      writeFileSync(file, JSON.stringify({ platform: `${process.platform} ${process.arch}`, mode: desktop?.mode ?? null, ...player.report() }, null, 1) + '\n')
      mainLog.info('player', '导出播放记录', { file })
      return file
    },
    home: () => player.home(),
    mediaStatus: () => library.statusList(),
    chooseDir: async (scene: SceneId) => {
      const r = await dialog.showOpenDialog({ title: `选择「${SCENE_TEXT[scene]}」的视频目录`, properties: ['openDirectory'] })
      if (r.canceled || !r.filePaths[0]) return library.statusList()
      setSetting(db!, MEDIA_CONFIG_KEY, { ...normalizeMediaConfig(getSetting(db!, MEDIA_CONFIG_KEY)), [scene]: r.filePaths[0] })
      return mediaChanged()
    },
    resetDir: (scene: SceneId) => {
      setSetting(db!, MEDIA_CONFIG_KEY, { ...normalizeMediaConfig(getSetting(db!, MEDIA_CONFIG_KEY)), [scene]: null })
      return mediaChanged()
    },
  }

  // 交付（15 号）：首次启动向导、导出验收记录（只有计数和状态，见 release.ts）
  const release = new ReleaseService({
    db,
    log: mainLog,
    logDir,
    home: homedir(),
    automated: SMOKE || PROBE || !!ACCEPTANCE_DIR,
    hasKey: () => keys.status(modelOrigins(readModelConfig(mainDb))),
    media: () => library.statusList(),
    env: () => ({
      app: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      os: `${osVersion()} ${osRelease()}`,
      packaged: app.isPackaged,
      appUserModelId: process.platform === 'win32' ? APP_ID : null,
      encryption: safeStorage.isEncryptionAvailable(),
      notifications: Notification.isSupported(),
      relaunches: relaunchHistory(process.env).length,
    }),
    ocr: async () => {
      const ask = async (method: string, params: unknown) => {
        try {
          await bridge.start()
          return await bridge.request(method, params, 15_000)
        } catch (e) {
          return { error: e instanceof Error ? e.message.slice(0, 120) : String(e) }
        }
      }
      return {
        status: bridge.status(),
        deps: await ask('timetable.deps', {}),
        embed: await ask('embed.status', { modelDir: embedModelDir }),
        modelDir: embedModelDir ? (embedModelDir.startsWith(process.resourcesPath) ? 'resources/models' : 'dev') : null,
      }
    },
    runtime: () => {
      const st = player.status()
      return {
        desktopMode: desktop?.mode ?? null,
        day: { state: day.view().state, forced: day.view().forced ?? null },
        player: {
          scene: st.scene,
          playing: st.playing,
          stalls: st.stalls,
          recent: st.history.slice(-30).map((h) => ({ at: new Date(h.at).toISOString(), layer: h.layer, scene: h.scene, variant: h.variant, clip: h.clip, why: h.why })),
        },
      }
    },
  })
  bus.onAny((e) => release.noteEvent(e.type))
  const recordDir = () =>
    process.env.GSD_RECORD_DIR ?? (app.isPackaged ? join(app.getPath('desktop'), '共生岛验收记录') : join(userData, 'records'))
  const releaseIpc = {
    onboarding: () => release.onboarding(),
    finish: (skipped: boolean) => release.finishOnboarding(skipped),
    exportRecord: async (note: string | null) => {
      const file = await release.exportRecord(recordDir(), process.platform, note)
      if (app.isPackaged && !SMOKE) void shell.showItemInFolder(file)
      return file
    },
  }

  const desktopIpc = {
    hello: () => {
      if (!desktop) throw new Error('桌面窗口没有启动')
      return desktop.hello()
    },
    stats: (s: Parameters<DesktopService['stats']>[0]) => desktop?.stats(s),
    openMain,
    probeView: () => desktop?.probeView() ?? null,
    probeAnswer: (id: string, a: Parameters<DesktopService['probeAnswer']>[1]) => desktop?.probeAnswer(id, a),
    popup: (req: PopupRequest, anchor: PopupAnchor) => desktop?.openPopup(req, anchor),
    cards: (patch: Parameters<DesktopService['setCards']>[0]) => void desktop?.setCards(patch),
    popupGet: () => desktop?.popup.get() ?? null,
    popupResize: (h: number) => desktop?.popup.resize(h),
    popupDone: (r: PopupClosed['result']) => desktop?.popup.done(r),
  }
  registerIpc({ db, dbPath, logDir, log, ocr, todo, reschedule, reminders, importer, chat, models, memory, memcheck, ownPage: (url) => isOwnPage(RENDERER_DIR, url, DEV_URL), desktop: desktopIpc, player: playerIpc, dayflow: day, release: releaseIpc })
  // 自动验收时不开主窗口：别挡住桌面窗口（被挡住会暂停）
  if (!PROBE && !ACCEPTANCE_DIR) mainWindow = createMainWindow()

  // 桌面窗口（12 号）：岛屿画面 + 今日待办卡贴在桌面上，托盘；验证工具模式下固定贴桌面、不建托盘
  if (!SMOKE) {
    const native = desktopModeFor(process.platform)
    desktop = new DesktopService({
      db,
      log,
      preload: PRELOAD,
      prepare: prepareWindow,
      openMain,
      quit: () => app.quit(),
      forceMode: PROBE ? (native ?? 'window') : undefined,
      tray: !PROBE,
      probe: PROBE,
      library,
      player,
      ignoreBattery: !!ACCEPTANCE_DIR,
    })
    desktop.onArrive(() => proactive?.arrive())
    const ds = desktop
    void ds
      .start()
      .then(() => {
        startWatchdogIfNeeded(ds.mode, mainLog)
        if (ACCEPTANCE_DIR) void runAcceptanceAndQuit()
        if (!PROBE) return
        const probe = new DesktopProbe({ desktop: ds, log: mainLog, logDir, preload: PRELOAD, prepare: prepareWindow })
        ds.probe = probe
        void probe.start()
      })
      .catch((e: unknown) => mainLog.error('desktop', '桌面窗口没有启动', { err: e instanceof Error ? e : new Error(String(e)) }))
  }
  // 启动验证时不在这里看：smoke 自己拨好数据再调 tick，免得开发机上的真提醒混进来
  if (!SMOKE) tick('startup')

  if (SMOKE) {
    const smokeDb = db
    void runSmoke({
      win: mainWindow!,
      db,
      bus,
      ocr,
      log,
      todo,
      reschedule,
      reminders,
      importer,
      chat,
      memory,
      proactive,
      // 12 号：smoke 里以普通窗口模式起一个桌面窗口，测完关掉
      desktop: {
        start: async () => {
          const ds = new DesktopService({ db: smokeDb, log: mainLog, preload: PRELOAD, prepare: prepareWindow, openMain, quit: () => app.quit(), forceMode: 'window', tray: false, library, player, ignoreBattery: true })
          desktop = ds
          await ds.start()
          return { window: ds.host?.window ?? null, push: (e) => ds.send(e), service: ds }
        },
        stop: () => {
          desktop?.stop()
          desktop = null
        },
      },
      player,
      library,
      dayflow: day,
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
    if (db && !PROBE) openMain('/')
  })

  app
    .whenReady()
    .then(boot)
    .catch((e: unknown) => {
      // 数据库打不开、迁移失败这类问题：告诉用户原因然后退出，不带着半个状态继续跑。
      // 这里用 app.exit 没问题：看门狗要等桌面窗口起来以后才启动（startWatchdogIfNeeded），这时还没有它，不会被当成崩溃重启
      const err = e instanceof Error ? e : new Error(String(e))
      log?.error('app', '启动失败', { err })
      if (SMOKE) console.error(err.stack ?? err.message)
      else dialog.showErrorBox('共生岛启动失败', err.message)
      app.exit(1)
    })

  // 有桌面窗口和托盘时，关掉主窗口不退出（从托盘「退出共生岛」退出）；启动验证时窗口全关了就退出
  app.on('window-all-closed', () => {
    if (!desktop) app.quit()
  })
  // Windows 注销 / 关机：不算崩溃，别让看门狗再拉起来
  app.on('browser-window-created', (_e, w) => w.on('session-end', () => watchdog?.bye()))
  app.on('activate', () => {
    if (app.isReady() && db && !PROBE) openMain('/')
  })

  app.on(
    'before-quit',
    quitHandler({
      begin: () => {
        log?.info('app', '退出')
        watchdog?.bye()
        clearInterval(tickTimer)
        desktop?.stop()
      },
      stopService: async () => ocr?.stop(),
      closeDb: () => db?.close(),
      quit: () => app.quit(),
    }),
  )
}

process.on('uncaughtException', (err) => {
  log?.error('app', '未捕获的异常', { err })
})
process.on('unhandledRejection', (reason) => {
  log?.error('app', '未处理的 Promise 拒绝', { err: reason instanceof Error ? reason : new Error(String(reason)) })
})
