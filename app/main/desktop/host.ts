/**
 * 桌面窗口本身（12 号分支，ADR-008 第 1、2、5、6 节）：按模式建窗口、嵌进壁纸层、定时自检、Explorer 重启后重嵌、
 * 窗口被系统销毁就重建、嵌不进去退回普通窗口；显示器变化时重新定位。
 *
 *   wallpaper    Windows：无边框、不可聚焦的窗口，嵌进桌面壁纸层（embed.ts）
 *   mac-desktop  macOS：type 'desktop'，所有桌面空间都显示
 *   window       普通窗口（开发、兜底）
 * 只铺主显示器；其他显示器保持系统壁纸。
 */
import { BaseWindow, BrowserWindow, screen, type Display } from 'electron'
import { workAreaInsets, type DesktopMode, type EmbedProblem, type Layout } from '@shared/desktop'
import type { Logger } from '../log/logger'
import { checkEmbed, embedWallpaper, place, type EmbedReport, type EmbedVariant } from './embed'
import { guardWallpaperDestroy, hwndOf, type Win32 } from './win32'

/** 自检间隔（ADR-008：每隔几秒） */
const CHECK_MS = 5_000
/** Explorer 重启后，Progman 要过一会儿才建好：按这个间隔重试 */
const REEMBED_RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000]
/** 启动时资源管理器还没建好桌面：最多等这么久再退回普通窗口 */
const EXPLORER_WAIT_MS = 30_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const explorerNotReady = (l: Layout) => l.kind === 'none' && (l.reason === 'no_progman' || l.reason === 'no_defview')

export interface HostOptions {
  mode: DesktopMode
  w32: Win32 | null
  /** 建好窗口后调：装链接拦截、加载 #/desktop */
  prepare: (win: BrowserWindow) => void
  preload: string
  log: Logger
  /** 新版布局先用哪种样式组合（验证工具会换着试） */
  variant?: EmbedVariant
}

export type HostEvent =
  | { kind: 'created'; win: BrowserWindow }
  | { kind: 'embedded'; report: EmbedReport }
  | { kind: 'reembedded'; why: string; ok: boolean; problems: EmbedProblem[] }
  | { kind: 'fallback'; reason: string }
  | { kind: 'layout' }

export class DesktopHost {
  private win: BrowserWindow | null = null
  /** Windows：接 TaskbarCreated 广播和 Raw Input 的隐藏窗口 */
  private helper: BaseWindow | null = null
  private layout: Layout | null = null
  private checkTimer: NodeJS.Timeout | undefined
  private retryTimers: NodeJS.Timeout[] = []
  private stopped = false
  private listeners: ((e: HostEvent) => void)[] = []
  private taskbarMsg = 0
  /** 实际的模式：嵌不进去时从 wallpaper 变成 window */
  mode: DesktopMode
  fallbackReason: string | null = null
  lastEmbed: EmbedReport | null = null
  stats = { reembeds: 0, recreated: 0, checks: 0 }

  constructor(private o: HostOptions) {
    this.mode = o.mode
  }

  on(fn: (e: HostEvent) => void): () => void {
    this.listeners.push(fn)
    return () => (this.listeners = this.listeners.filter((f) => f !== fn))
  }
  private emit(e: HostEvent) {
    for (const f of this.listeners) f(e)
  }

  get window(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }
  /** Windows：桌面窗口的句柄（没有是 0） */
  hwnd(): number {
    const w = this.window
    return w && process.platform === 'win32' ? hwndOf(w.getNativeWindowHandle()) : 0
  }
  helperHwnd(): number {
    return this.helper && !this.helper.isDestroyed() ? hwndOf(this.helper.getNativeWindowHandle()) : 0
  }
  /** 给 forwarder 用：在隐藏窗口上接某个 Windows 消息 */
  hookHelper(msg: number, fn: (wParam: Buffer, lParam: Buffer) => void): boolean {
    if (!this.helper || this.helper.isDestroyed()) return false
    this.helper.hookWindowMessage(msg, fn)
    return true
  }
  currentLayout(): Layout | null {
    return this.layout
  }
  display(): Display {
    return screen.getPrimaryDisplay()
  }
  /** 卡片离窗口四边多远：贴桌面时避开任务栏 / 菜单栏和程序坞，普通窗口是 0 */
  insets() {
    const d = this.display()
    return this.mode === 'window' ? { top: 0, right: 0, bottom: 0, left: 0 } : workAreaInsets(d.bounds, d.workArea)
  }

  async start(): Promise<void> {
    this.stopped = false
    if (this.mode === 'wallpaper') this.startHelper()
    await this.create()
    screen.on('display-metrics-changed', this.onDisplay)
    screen.on('display-added', this.onDisplay)
    screen.on('display-removed', this.onDisplay)
    this.checkTimer = setInterval(() => void this.check(), CHECK_MS)
  }

  stop(): void {
    this.stopped = true
    clearInterval(this.checkTimer)
    for (const t of this.retryTimers) clearTimeout(t)
    this.retryTimers = []
    screen.off('display-metrics-changed', this.onDisplay)
    screen.off('display-added', this.onDisplay)
    screen.off('display-removed', this.onDisplay)
    const w = this.window
    this.win = null
    w?.destroy()
    if (this.helper && !this.helper.isDestroyed()) this.helper.destroy()
    this.helper = null
  }

  /** 验证工具换一种样式组合再嵌一次 */
  async reembed(variant: EmbedVariant, why: string): Promise<EmbedReport | null> {
    this.o.variant = variant
    return this.embed(why)
  }

  private startHelper() {
    const w32 = this.o.w32
    if (!w32) return
    this.helper = new BaseWindow({ show: false, width: 64, height: 64, skipTaskbar: true, focusable: false, frame: false })
    // Explorer 重启会广播 TaskbarCreated（只发给顶层窗口，所以接在隐藏窗口上）
    this.taskbarMsg = w32.registerMessage('TaskbarCreated')
    if (this.taskbarMsg) this.helper.hookWindowMessage(this.taskbarMsg, () => this.onShellRestart())
  }

  private onShellRestart() {
    this.o.log.info('desktop', '资源管理器重启了，重新嵌入')
    for (const t of this.retryTimers) clearTimeout(t)
    this.retryTimers = REEMBED_RETRY_MS.map((ms, i) =>
      setTimeout(() => {
        if (this.stopped) return
        // 后面几次只在还没嵌好时才做
        if (i > 0 && this.layout && this.o.w32 && this.window && checkEmbed(this.o.w32, this.hwnd(), this.layout).length === 0) return
        void this.repair('taskbar_created', true)
      }, ms),
    )
  }

  private async create(): Promise<void> {
    const d = this.display()
    const common = {
      show: false,
      backgroundColor: '#1d2a24',
      webPreferences: {
        preload: this.o.preload,
        spellcheck: false,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        // 嵌进壁纸层后 Chromium 判断不了自己被没被挡住，节流交给主进程（monitor.ts）
        backgroundThrottling: false,
      },
    }
    let win: BrowserWindow
    if (this.mode === 'wallpaper') {
      win = new BrowserWindow({
        ...common,
        ...d.bounds,
        frame: false,
        // 不要缩放边框：默认的 thickFrame 会让 Chromium 在嵌进去以后仍留左右下各 7 px 的边，
        // 画面两边露出原壁纸、鼠标坐标也跟着偏（12-13 Windows 实测）
        thickFrame: false,
        skipTaskbar: true,
        focusable: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        hasShadow: false,
        title: '共生岛桌面',
      })
      const w32 = this.o.w32
      if (w32) {
        const hwnd = hwndOf(win.getNativeWindowHandle())
        guardWallpaperDestroy(win, () => w32.notifyDestroy(hwnd))
      }
    } else if (this.mode === 'mac-desktop') {
      win = new BrowserWindow({
        ...common,
        ...d.bounds,
        type: 'desktop',
        frame: false,
        skipTaskbar: true,
        focusable: false,
        hasShadow: false,
        enableLargerThanScreen: true,
        resizable: false,
        movable: false,
        title: '共生岛桌面',
      })
      win.setVisibleOnAllWorkspaces(true)
    } else {
      win = new BrowserWindow({ ...common, width: 1280, height: 720, useContentSize: true, title: '共生岛 · 桌面（普通窗口）' })
    }
    this.win = win
    win.on('closed', () => {
      if (this.win !== win) return
      this.win = null
      if (this.stopped) return
      // 被系统销毁（Explorer 重启时壁纸层跟着没了）：重建
      this.layout = null
      this.stats.recreated++
      this.o.log.warn('desktop', '桌面窗口被关掉了，重建')
      setTimeout(() => void (this.stopped ? undefined : this.create()), 500)
    })
    this.o.prepare(win)
    this.emit({ kind: 'created', win })

    if (this.mode === 'window') {
      win.once('ready-to-show', () => win.show())
      return
    }
    // 先以不抢焦点的方式显示出来（Chromium 才会开始画），再马上嵌进去
    win.showInactive()
    if (this.mode === 'wallpaper') await this.embed('start')
  }

  private async embed(why: string): Promise<EmbedReport | null> {
    const w32 = this.o.w32
    const self = this.hwnd()
    const win = this.window
    if (!w32 || !self || !win) return null
    // 旧窗口的异步重试不得修改新窗口的布局，也不得把新窗口降级为普通窗口。
    const expired = () => this.stopped || this.window !== win
    let report = await embedWallpaper(w32, self, this.o.variant ?? 'layered')
    if (expired()) return null
    // 资源管理器还没起来（开机、或者它重启时我们被看门狗拉起来）：等它建好桌面再嵌，最多等 EXPLORER_WAIT_MS
    for (let waited = 0; why === 'start' && explorerNotReady(report.layout) && waited < EXPLORER_WAIT_MS && !this.stopped; waited += 1_000) {
      await sleep(1_000)
      if (expired()) return null
      report = await embedWallpaper(w32, self, this.o.variant ?? 'layered')
      if (expired()) return null
    }
    // ADR-008 清单第 1 项「不通过怎么办」：新版布局换一种样式组合再试（没有壁纸层时换样式也没用）
    if (!report.ok && report.layout.kind === 'raised' && report.variant === 'layered' && why === 'start' && !report.problems.includes('no_wallpaper_layer')) {
      this.o.log.warn('desktop', '分层子窗口没嵌好，换不分层的再试', { problems: report.problems.join(',') })
      report = await embedWallpaper(w32, self, 'plain')
      if (expired()) return null
      if (report.ok) this.o.variant = 'plain'
    }
    this.lastEmbed = report
    this.layout = report.layout
    this.o.log.info('desktop', '嵌入壁纸层', {
      why,
      ok: report.ok,
      layout: report.layout.kind,
      spawned: report.spawned,
      variant: report.variant,
      problems: report.problems.join(','),
      inset: report.inset ? `${report.inset.left},${report.inset.top},${report.inset.right},${report.inset.bottom}` : null,
      ms: report.ms,
    })
    this.emit({ kind: 'embedded', report })
    if (!report.ok && why === 'start') this.fallback(`嵌不进桌面（${report.layout.kind}：${report.problems.join('、')}）`)
    return report
  }

  /** 嵌不进去：换成普通窗口，保证能演示（托盘里提示原因） */
  private fallback(reason: string) {
    this.o.log.warn('desktop', '退回普通窗口', { reason })
    this.fallbackReason = reason
    this.mode = 'window'
    const w = this.window
    this.win = null
    w?.destroy()
    void this.create()
    this.emit({ kind: 'fallback', reason })
  }

  /** 定时自检：还嵌着吗、z 序对吗；被挤掉就重新摆，父窗口没了就重新嵌 */
  private async check() {
    if (this.stopped || this.mode !== 'wallpaper' || !this.o.w32 || !this.layout || !this.window) return
    this.stats.checks++
    // no_wallpaper_layer 在嵌入时已经发过一次 0x052C 了，自检里不再反复发
    const problems = checkEmbed(this.o.w32, this.hwnd(), this.layout).filter((p) => p !== 'no_wallpaper_layer')
    if (problems.length) await this.repair(`check:${problems.join(',')}`, problems.includes('wrong_parent') || problems.includes('missing'))
  }

  private async repair(why: string, full: boolean) {
    const w32 = this.o.w32
    const self = this.hwnd()
    if (!w32 || !self) return
    this.stats.reembeds++
    if (full || !this.layout) {
      const r = await this.embed(why)
      this.emit({ kind: 'reembedded', why, ok: !!r?.ok, problems: r?.problems ?? ['missing'] })
      return
    }
    place(w32, self, this.layout, this.o.variant ?? 'layered', w32.primaryMonitor().rect)
    const problems = checkEmbed(w32, self, this.layout)
    this.o.log.info('desktop', '重新摆放', { why, ok: problems.length === 0 })
    this.emit({ kind: 'reembedded', why, ok: problems.length === 0, problems })
  }

  private displayTimer: NodeJS.Timeout | undefined
  /** 分辨率、缩放、显示器增减：等半秒（系统会连发几次）再重新定位 */
  private onDisplay = () => {
    clearTimeout(this.displayTimer)
    this.displayTimer = setTimeout(() => {
      const w = this.window
      if (!w || this.stopped) return
      if (this.mode === 'wallpaper' && this.o.w32 && this.layout) void this.repair('display_changed', false)
      else if (this.mode === 'mac-desktop') w.setBounds(this.display().bounds)
      this.emit({ kind: 'layout' })
    }, 500)
  }
}
