/**
 * 桌面窗口服务（12 号分支，ADR-008）：把桌面窗口（host）、鼠标转发（forwarder）、暂停与省电（monitor）、托盘串起来，
 * 给 IPC 和 11 号的主动消息（「回到桌面」）用。
 *
 * 模式（@shared/desktop 的 resolveMode）：环境变量 GSD_DESKTOP=wallpaper|mac-desktop|window 优先，其次托盘里存的设置，
 * 默认打包版贴桌面、开发版普通窗口。其他环境变量：
 *   GSD_FORWARD=native|synthetic   鼠标送进页面的方式（默认 native = sendInputEvent）
 *   GSD_MEDIA_DIR                  视频资源目录（见 ../player/media.ts）
 *   GSD_DESKTOP_DEBUG=1            托盘里显示调试菜单（模拟电池、显示帧率、导出性能记录）；开发版总是显示
 */
import { app, globalShortcut, powerMonitor, protocol, shell, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_DESKTOP_CONFIG,
  DESKTOP_CONFIG_KEY,
  desktopModeFor,
  normalizeDesktopConfig,
  resolveMode,
  type DesktopConfig,
  type DesktopEvent,
  type DesktopLayout,
  type DesktopMode,
  type DesktopStats,
  type CardCorner,
  type PlayState,
  type PopupAnchor,
  type PopupClosed,
  type PopupRequest,
  type ProbeAnswer,
  type ProbeView,
} from '@shared/desktop'
import { DESKTOP_CHANNEL } from '@shared/ipc'
import type { Db } from '../db'
import { getSetting, setSetting } from '../db/settings'
import type { Logger } from '../log/logger'
import { Forwarder, type ForwardMode } from './forwarder'
import { DesktopHost } from './host'
import { loadMacCg, type MacCg } from './mac'
import { MEDIA_SCHEME, type MediaLibrary } from '../player/media'
import type { PlayerService } from '../player/service'
import { DesktopMonitor } from './monitor'
import { DesktopPopup } from './popup'
import { AppTray } from './tray'
import { koffiError } from './koffi'
import { loadWin32, type Win32 } from './win32'

/** 「用户在」：桌面露着，并且最近 5 分钟内动过键盘鼠标 */
const PRESENT_IDLE_S = 300
/** 打开主窗口的全局快捷键 */
const SHORTCUT = 'CommandOrControl+Alt+G'

/** 要在 app ready 之前调：注册 gsd-media 协议，关掉 Chromium 在 Windows 上自己的遮挡判断（ADR-008 第 4 节） */
export function prepareDesktopSwitches(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }])
  if (process.platform === 'win32') app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
}

/** app ready 以后调一次：gsd-media://<场景>/<文件> 交给视频资源库（主窗口首页、桌面页都用） */
export function handleMediaProtocol(library: MediaLibrary): void {
  protocol.handle(MEDIA_SCHEME, (req) => library.serve(req.url, req.headers.get('range')))
}

export interface DesktopServiceOptions {
  db: Db
  log: Logger
  preload: string
  /** 给新窗口装链接拦截并加载某一页（#/desktop、#/probe） */
  prepare: (win: BrowserWindow, route: string) => void
  /** 打开主窗口的某一页 */
  openMain: (path: string) => void
  quit: () => void
  /** 验证工具模式下：固定用这个模式、不建托盘 */
  forceMode?: DesktopMode
  tray?: boolean
  /** 验证工具模式：桌面页显示测试卡片，不显示待办卡 */
  probe?: boolean
  /** 视频资源（13 号） */
  library: MediaLibrary
  /** 播放器（13 号）：桌面页的进度、播放 / 暂停状态交给它 */
  player?: PlayerService | null
  /** 不管电池供电（播放器自动验收） */
  ignoreBattery?: boolean
}

export class DesktopService {
  private config: DesktopConfig = DEFAULT_DESKTOP_CONFIG
  private w32: Win32 | null = null
  private cg: MacCg | null = null
  host: DesktopHost | null = null
  forwarder: Forwarder | null = null
  monitor: DesktopMonitor | null = null
  private tray: AppTray | null = null
  private showStats = false
  private arriveListeners: (() => void)[] = []
  /** 14 号：桌面图标上面的浮层窗口（确认框、输入条） */
  popup: DesktopPopup
  private visible = false
  readonly debug: boolean
  forwardMode: ForwardMode

  constructor(private o: DesktopServiceOptions) {
    this.debug = !app.isPackaged || process.env.GSD_DESKTOP_DEBUG === '1'
    this.showStats = this.debug
    this.forwardMode = process.env.GSD_FORWARD === 'synthetic' ? 'synthetic' : 'native'
    this.popup = new DesktopPopup({
      preload: o.preload,
      prepare: o.prepare,
      log: o.log,
      onClosed: (c: PopupClosed) => this.send({ kind: 'popup', closed: c }),
      onOpened: (r: PopupRequest) => this.send({ kind: 'popup-open', popup: r.kind, persona: r.kind === 'chat' ? r.persona : null }),
    })
  }

  get mode(): DesktopMode {
    return this.host?.mode ?? 'window'
  }

  async start(): Promise<void> {
    this.config = normalizeDesktopConfig(getSetting(this.o.db, DESKTOP_CONFIG_KEY))
    if (this.o.tray !== false) {
      this.tray = new AppTray({
        open: (p) => this.o.openMain(p),
        setOnDesktop: (on) => void this.setConfig({ mode: on ? 'desktop' : 'window' }, true),
        setPaused: (on) => void this.setConfig({ paused: on }),
        setFakeBattery: (on) => void this.setConfig({ fakeBattery: on }),
        setCorner: (c) => void this.setCards({ corner: c }),
        setShowStats: (on) => {
          this.showStats = on
          this.pushLayout()
          this.refreshTray()
        },
        exportTimeline: () => this.exportTimeline(),
        quit: () => this.o.quit(),
      })
      if (!globalShortcut.register(SHORTCUT, () => this.o.openMain('/'))) this.o.log.warn('desktop', '全局快捷键被占用', { shortcut: SHORTCUT })
    }
    await this.startHost()
  }

  stop(): void {
    this.popup.close()
    this.stopHost()
    this.tray?.destroy()
    this.tray = null
    globalShortcut.unregister(SHORTCUT)
  }

  private resolve(): DesktopMode {
    return this.o.forceMode ?? resolveMode({ platform: process.platform, packaged: app.isPackaged, env: process.env.GSD_DESKTOP, config: this.config })
  }

  /** 验证工具用：岛屿视频在不在 */
  get hasMediaDir(): boolean {
    return this.o.library.has('island')
  }

  private async startHost() {
    let mode = this.resolve()
    let reason: string | null = null
    if (mode === 'wallpaper') {
      this.w32 = loadWin32()
      if (!this.w32) {
        // 调不了 Win32 就嵌不进去：直接用普通窗口，保证能演示
        reason = `系统接口加载失败（${koffiError ?? 'koffi'}）`
        mode = 'window'
      }
    }
    if (mode === 'mac-desktop') {
      this.cg = loadMacCg()
      if (!this.cg) this.o.log.warn('desktop', '系统接口加载失败，桌面上的鼠标转发和遮挡判断不可用', { err: koffiError })
    }
    const host = new DesktopHost({
      mode,
      w32: this.w32,
      preload: this.o.preload,
      prepare: (win) => this.o.prepare(win, '/desktop'),
      log: this.o.log,
    })
    this.host = host
    if (reason) {
      host.fallbackReason = reason
      this.o.log.warn('desktop', '退回普通窗口', { reason })
    }
    host.on((e) => {
      if (e.kind === 'created') e.win.webContents.on('did-finish-load', () => this.pushAll())
      if (e.kind === 'fallback' || e.kind === 'layout' || e.kind === 'embedded') {
        this.pushLayout()
        this.refreshTray()
      }
    })
    this.forwarder = new Forwarder({ host, w32: this.w32, cg: this.cg, mode: this.forwardMode, log: this.o.log })
    this.monitor = new DesktopMonitor({
      host,
      w32: this.w32,
      cg: this.cg,
      log: this.o.log,
      getUserPaused: () => this.config.paused,
      getFakeBattery: () => this.config.fakeBattery,
      ignoreBattery: this.o.ignoreBattery,
      onChange: (play, visible) => this.onPlay(play, visible),
    })
    await host.start()
    this.monitor.start()
    if (host.mode !== 'window') this.forwarder.start()
    this.o.log.info('desktop', '桌面窗口', { mode: host.mode, forward: this.forwardMode, fallback: host.fallbackReason })
    this.refreshTray()
    if (process.env.GSD_DESKTOP_SELFTEST && !app.isPackaged) setTimeout(() => void this.selfTest(process.env.GSD_DESKTOP_SELFTEST!), 8000)
  }

  /** 开发自检（GSD_DESKTOP_SELFTEST=目录）：8 秒后把桌面页截下来（只截自己的页面，不要屏幕录制权限），连同状态写进目录 */
  private async selfTest(dir: string) {
    const w = this.host?.window
    if (!w) return
    mkdirSync(dir, { recursive: true })
    const img = await w.webContents.capturePage()
    writeFileSync(join(dir, `desktop_${this.mode}.png`), img.toPNG())
    writeFileSync(
      join(dir, `desktop_${this.mode}.json`),
      JSON.stringify(
        {
          hello: this.hello(),
          bounds: w.getBounds(),
          stats: this.lastStats,
          host: this.host ? { ...this.host.stats, fallback: this.host.fallbackReason, embed: this.host.lastEmbed } : null,
          forwarder: this.forwarder ? { counts: this.forwarder.counts, source: this.forwarder.buttonSource } : null,
          timeline: this.monitor?.timeline.slice(-8),
        },
        null,
        1,
      ),
    )
    this.o.log.info('desktop', '自检截图已写', { dir })
  }

  private stopHost() {
    this.forwarder?.stop()
    this.monitor?.stop()
    this.host?.stop()
    this.forwarder = null
    this.monitor = null
    this.host = null
  }

  async setConfig(patch: Partial<DesktopConfig>, restart = false): Promise<void> {
    this.config = normalizeDesktopConfig({ ...this.config, ...patch })
    setSetting(this.o.db, DESKTOP_CONFIG_KEY, this.config)
    if (restart) {
      this.stopHost()
      await this.startHost()
    } else {
      this.monitor?.tick()
    }
    this.refreshTray()
  }

  private refreshTray() {
    this.tray?.update({
      onDesktop: this.mode !== 'window',
      canDesktop: desktopModeFor(process.platform) !== null,
      paused: this.config.paused,
      fallbackReason: this.host?.fallbackReason ?? null,
      debug: this.debug,
      fakeBattery: this.config.fakeBattery,
      showStats: this.showStats,
      corner: this.config.corner,
    })
  }

  /** 14 号：卡片的角、收起（托盘、桌面页上的按钮） */
  async setCards(patch: { corner?: CardCorner; collapsed?: boolean }): Promise<void> {
    await this.setConfig(patch)
    this.pushLayout()
  }

  /** 14 号：要不要用浮层窗口（贴桌面时用；普通窗口模式页面自己能拿焦点，直接在页面里弹）。GSD_POPUPS=1 强制用（smoke） */
  get popups(): boolean {
    return this.mode !== 'window' || process.env.GSD_POPUPS === '1'
  }

  openPopup(req: PopupRequest, anchor: PopupAnchor): void {
    this.popup.open(req, anchor)
  }

  private onPlay(play: PlayState, visible: boolean) {
    // 桌面被挡住时鼠标转发整个停掉
    this.forwarder?.setEnabled(visible && this.mode !== 'window')
    this.o.player?.setPlaying(play.state === 'play')
    this.send({ kind: 'state', play, visible })
    const arrived = visible && !this.visible
    this.visible = visible
    if (arrived && this.mode !== 'window') for (const f of this.arriveListeners) f()
  }

  /** 11 号：桌面从被挡住变成露出来（关掉最大化窗口、Win+D、解锁后） */
  onArrive(fn: () => void): void {
    this.arriveListeners.push(fn)
  }

  /** 11 号：用户在不在桌面前（普通窗口模式下由调用方按主窗口焦点判断） */
  present(): boolean {
    if (this.mode === 'window' || !this.monitor) return false
    return this.monitor.current.visible && powerMonitor.getSystemIdleTime() < PRESENT_IDLE_S
  }

  layout(): DesktopLayout {
    const host = this.host
    return {
      mode: this.mode,
      insets: host ? host.insets() : { top: 0, right: 0, bottom: 0, left: 0 },
      debug: this.showStats,
      forward: this.mode === 'window' ? 'none' : this.forwardMode,
      hasMedia: this.o.library.has('island'),
      probe: !!this.o.probe,
      corner: this.config.corner,
      collapsed: this.config.collapsed,
      popups: this.popups,
    }
  }

  // —— IPC ——

  hello(): { layout: DesktopLayout; play: PlayState; visible: boolean } {
    const cur = this.monitor?.current ?? { play: { state: 'play', reason: null } as PlayState, visible: true }
    return { layout: this.layout(), ...cur }
  }

  /** 实机验证工具（--desktop-probe 时由 index.ts 装上） */
  probe: { view(): ProbeView; answer(id: string, a: ProbeAnswer): void } | null = null
  probeView(): ProbeView | null {
    return this.probe?.view() ?? null
  }
  probeAnswer(id: string, a: ProbeAnswer): void {
    this.probe?.answer(id, a)
  }

  stats(s: DesktopStats): void {
    this.monitor?.recordStats(s)
    if (s.player) this.o.player?.progress(s.player)
    this.lastStats = s
  }
  lastStats: DesktopStats | null = null

  pushLayout(): void {
    this.send({ kind: 'layout', layout: this.layout() })
  }
  private pushAll() {
    this.pushLayout()
    if (this.monitor) this.send({ kind: 'state', ...this.monitor.current })
  }
  send(e: DesktopEvent): void {
    const w = this.host?.window
    if (w) w.webContents.send(DESKTOP_CHANNEL, e)
  }

  private shellTree() {
    try {
      return this.w32 && this.host ? this.w32.snapshot(this.host.hwnd()) : null
    } catch {
      return null
    }
  }

  /** 托盘「导出性能记录」：帧率、CPU、播放状态的时间线写到桌面上（SPEC-DS-10 的证据），附带嵌入结果和窗口树 */
  exportTimeline(dir = app.getPath('desktop')): string | null {
    if (!this.monitor) return null
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `共生岛性能记录_${stamp}.json`)
    writeFileSync(
      file,
      JSON.stringify(
        {
          spec: 'SPEC-DS-10',
          note: '每秒一行：播放状态与原因、挡住桌面的窗口类名、背景 / 人物层每秒呈现帧数、累计丢帧、本应用 CPU 合计与 GPU 进程 CPU（%，一个核 = 100）',
          platform: `${process.platform} ${process.arch}`,
          mode: this.mode,
          forward: this.forwardMode,
          host: this.host ? { ...this.host.stats, fallbackReason: this.host.fallbackReason } : null,
          // 看不见画面时查原因用：嵌入结果和现在的壳层窗口树（只有类名、句柄、位置、样式，没有标题）
          embed: this.host?.lastEmbed ? { ...this.host.lastEmbed, before: undefined, after: undefined } : null,
          shellTree: this.shellTree(),
          timeline: this.monitor.timeline,
        },
        null,
        1,
      ) + '\n',
    )
    shell.showItemInFolder(file)
    return file
  }
}
