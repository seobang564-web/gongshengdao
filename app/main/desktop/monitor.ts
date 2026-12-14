/**
 * 暂停与省电（12 号分支，ADR-008 第 4 节，SPEC-DS-10）：主进程每秒看一次桌面露不露着，连同电源状态定播放 / 暂停 / 静态，
 * 推给桌面页；顺带记帧率和 CPU 的时间线（DS-10 的证据、验证工具都用它）。
 *
 *   挡住     Windows：本显示器上有可见、没最小化、没被隐藏的最大化 / 全屏窗口（Win32 枚举）；
 *            Mac：工作区被普通窗口（层级 0）盖住 ≥ 95%（全屏 App 在别的桌面空间，桌面本来就看不见）
 *   全屏程序 Windows：SHQueryUserNotificationState 报忙 / 全屏 D3D / 演示模式
 *   电池     powerMonitor（台式机可以在托盘调试菜单里模拟）
 *   锁屏 / 睡眠 powerMonitor 的 lock-screen / suspend
 * 普通窗口模式下不判断遮挡（Chromium 自己会管）。
 */
import { app, powerMonitor } from 'electron'
import { coveringWindow, desktopVisible, playState, type DesktopStats, type PlayInput, type PlayState, type VisibleWindow } from '@shared/desktop'
import type { Logger } from '../log/logger'
import type { DesktopHost } from './host'
import type { MacCg } from './mac'
import type { Win32 } from './win32'

const TICK_MS = 1_000
/** 时间线最多留多久（秒） */
const TIMELINE_MAX = 3600
/** SHQueryUserNotificationState：忙（全屏）、全屏 D3D、演示模式 */
const FULLSCREEN_STATES = new Set([2, 3, 4])

export interface TimelinePoint {
  /** 毫秒时间戳 */
  t: number
  state: PlayState['state']
  reason: string | null
  covered: string | null
  bgFps: number | null
  overlayFps: number | null
  dropped: number | null
  raf: number | null
  /** 本应用所有进程的 CPU 合计（%，一个核 = 100） */
  cpu: number
  /** GPU 进程的 CPU（%） */
  gpuCpu: number
}

export interface MonitorOptions {
  host: DesktopHost
  w32: Win32 | null
  cg: MacCg | null
  log: Logger
  getUserPaused: () => boolean
  getFakeBattery: () => boolean
  /** 不管电池（播放器自动验收时：测的是播放，不是省电规则） */
  ignoreBattery?: boolean
  onChange: (play: PlayState, visible: boolean) => void
}

export class DesktopMonitor {
  private timer: NodeJS.Timeout | undefined
  private locked = false
  private suspended = false
  private last: { play: PlayState; visible: boolean } | null = null
  private stats: DesktopStats | null = null
  private statsAt = 0
  input: PlayInput = { userPaused: false, locked: false, suspended: false, onBattery: false, covered: false, fullscreenApp: false }
  coveredBy: string | null = null
  timeline: TimelinePoint[] = []

  constructor(private o: MonitorOptions) {}

  start(): void {
    powerMonitor.on('lock-screen', this.onLock)
    powerMonitor.on('unlock-screen', this.onUnlock)
    powerMonitor.on('suspend', this.onSuspend)
    powerMonitor.on('resume', this.onResume)
    powerMonitor.on('on-battery', this.tick)
    powerMonitor.on('on-ac', this.tick)
    this.timer = setInterval(this.tick, TICK_MS)
    this.tick()
  }

  stop(): void {
    clearInterval(this.timer)
    powerMonitor.off('lock-screen', this.onLock)
    powerMonitor.off('unlock-screen', this.onUnlock)
    powerMonitor.off('suspend', this.onSuspend)
    powerMonitor.off('resume', this.onResume)
    powerMonitor.off('on-battery', this.tick)
    powerMonitor.off('on-ac', this.tick)
  }

  get current(): { play: PlayState; visible: boolean } {
    return this.last ?? { play: playState(this.input), visible: desktopVisible(this.input) }
  }

  /** 桌面页每秒报一次 */
  recordStats(s: DesktopStats): void {
    this.stats = s
    this.statsAt = Date.now()
  }

  private onLock = () => ((this.locked = true), this.tick())
  private onUnlock = () => ((this.locked = false), this.tick())
  private onSuspend = () => ((this.suspended = true), this.tick())
  private onResume = () => ((this.suspended = false), this.tick())

  tick = (): void => {
    const covering = this.covering()
    this.coveredBy = covering?.cls ?? null
    this.input = {
      userPaused: this.o.getUserPaused(),
      locked: this.locked,
      suspended: this.suspended,
      onBattery: this.o.getFakeBattery() || (!this.o.ignoreBattery && powerMonitor.isOnBatteryPower()),
      covered: !!covering,
      fullscreenApp: this.fullscreenApp(),
    }
    const play = playState(this.input)
    const visible = desktopVisible(this.input)
    if (!this.last || this.last.play.state !== play.state || this.last.play.reason !== play.reason || this.last.visible !== visible) {
      this.o.log.info('desktop', '播放状态', { state: play.state, reason: play.reason, visible, coveredBy: this.coveredBy })
      this.last = { play, visible }
      this.o.onChange(play, visible)
    }
    this.record(play)
  }

  private covering(): VisibleWindow | null {
    const host = this.o.host
    if (host.mode === 'window' || !host.window) return null
    if (this.o.w32) {
      const mon = this.o.w32.primaryMonitor()
      return coveringWindow(this.o.w32.topWindows(), mon.work)
    }
    if (this.o.cg) {
      const work = host.display().workArea
      const list = this.o.cg
        .windows()
        .filter((w) => w.layer === 0 && w.alpha > 0)
        .map((w) => ({ cls: `layer:${w.layer}`, rect: w.rect, minimized: false, cloaked: false, own: w.pid === process.pid }))
      return coveringWindow(list, work)
    }
    return null
  }

  private fullscreenApp(): boolean {
    if (this.o.host.mode === 'window' || !this.o.w32) return false
    return FULLSCREEN_STATES.has(this.o.w32.notificationState())
  }

  private record(play: PlayState) {
    let cpu = 0
    let gpuCpu = 0
    for (const m of app.getAppMetrics()) {
      cpu += m.cpu.percentCPUUsage
      if (m.type === 'GPU') gpuCpu += m.cpu.percentCPUUsage
    }
    const fresh = this.stats && Date.now() - this.statsAt < 2_500 ? this.stats : null
    this.timeline.push({
      t: Date.now(),
      state: play.state,
      reason: play.reason,
      covered: this.coveredBy,
      bgFps: fresh?.bgFps ?? null,
      overlayFps: fresh?.overlayFps ?? null,
      dropped: fresh?.dropped ?? null,
      raf: fresh?.raf ?? null,
      cpu: Math.round(cpu * 10) / 10,
      gpuCpu: Math.round(gpuCpu * 10) / 10,
    })
    if (this.timeline.length > TIMELINE_MAX) this.timeline.splice(0, this.timeline.length - TIMELINE_MAX)
  }
}
