/**
 * 鼠标转发（12 号分支，ADR-008 第 3 节）：壁纸层收不到鼠标，主进程旁听后送进桌面页。
 *
 *   门槛   约 30 Hz 读光标：Windows 用 WindowFromPoint 看正下方是不是桌面（图标列表 / 壁纸层）；
 *          Mac 用 CGWindowList 看光标处有没有别的窗口，并且要在工作区里（菜单栏、程序坞不算）
 *   左键   Windows：光标在桌面上时才打开 Raw Input 旁听（隐藏窗口接 WM_INPUT），离开就注销；注册失败退回轮询按键状态。
 *          Mac：轮询 CGEventSourceButtonState
 *   送进去 native = webContents.sendInputEvent（页面跟普通窗口一样，:hover 也生效）；
 *          synthetic = 推坐标给页面，页面 elementFromPoint 后自己合成事件（native 在实机上不生效时的兜底）
 * 只转发移动和左键。桌面被挡住时整个停掉（monitor 调 setEnabled(false)）。
 */
import { screen, type BrowserWindow } from 'electron'
import { contains, isDesktopClass, macOnDesktop, pageScale, PointerTracker, screenToPage, type MacWindow, type PointerOut, type PointerSample } from '@shared/desktop'
import { DESKTOP_CHANNEL } from '@shared/ipc'
import type { Logger } from '../log/logger'
import type { DesktopHost } from './host'
import type { MacCg } from './mac'
import { RI_MOUSE_LEFT_DOWN, RI_MOUSE_LEFT_UP, WM_INPUT, type Win32 } from './win32'

const POLL_MS = 33
/** Mac：窗口列表不用每次都拍，光标没动、按键没变就用上一次的 */
const MAC_WINDOWS_TTL_MS = 250

export type ForwardMode = 'native' | 'synthetic'

export interface ForwarderOptions {
  host: DesktopHost
  w32: Win32 | null
  cg: MacCg | null
  mode: ForwardMode
  log: Logger
}

export class Forwarder {
  private timer: NodeJS.Timeout | undefined
  private tracker = new PointerTracker()
  private enabled = true
  private rawOn = false
  private rawHooked = false
  private rawFailed = false
  private lastLeft = false
  private macWindows: { at: number; list: MacWindow[] } = { at: 0, list: [] }
  mode: ForwardMode
  /** 按键来源：raw（Raw Input）/ poll（轮询） */
  buttonSource: 'raw' | 'poll' = 'poll'
  counts = { move: 0, down: 0, up: 0, leave: 0, rawEvents: 0 }

  constructor(private o: ForwarderOptions) {
    this.mode = o.mode
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => this.tick(), POLL_MS)
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.send(this.tracker.reset())
    this.raw(false)
  }

  /** 桌面被挡住 / 换成普通窗口时关掉（不占开销） */
  setEnabled(on: boolean): void {
    if (on === this.enabled) return
    this.enabled = on
    if (!on) {
      this.send(this.tracker.reset())
      this.raw(false)
    }
  }

  setMode(mode: ForwardMode): void {
    this.send(this.tracker.reset())
    this.mode = mode
  }

  private tick() {
    const win = this.o.host.window
    if (!this.enabled || !win || this.o.host.mode === 'window') return
    const s = this.sample(win)
    this.send(this.tracker.sample(s))
    // 只在光标在桌面上时开 Raw Input
    if (this.o.w32) this.raw(this.tracker.active)
    if (this.buttonSource === 'poll') {
      const left = this.o.w32 ? this.o.w32.leftDown() : this.o.cg ? this.o.cg.leftDown() : false
      if (left !== this.lastLeft) {
        this.lastLeft = left
        this.send(this.tracker.button(left, this.o.cg ? this.sample(win, true) : s))
      }
    }
  }

  /** 这一刻的采样：光标在页面里的位置、正下方是不是桌面 */
  sample(win: BrowserWindow, fresh = false): PointerSample {
    const w32 = this.o.w32
    if (w32) {
      const self = this.o.host.hwnd()
      // 页面画在客户区里（窗口还带着边框时比窗口小一圈），缩放用显示器的（嵌进去后窗口 DPI 不准）——12-13 Windows 125% 实测
      const area = w32.clientRect(self)
      const p = w32.cursor()
      if (!contains(area, p)) return { page: null, onDesktop: false }
      const hit = w32.hitTest(p)
      const scale = pageScale(this.o.host.display().scaleFactor, w32.dpi(self))
      return { page: round(screenToPage(p, area, scale)), onDesktop: isDesktopClass(hit.cls) }
    }
    const p = screen.getCursorScreenPoint()
    const b = win.getBounds()
    if (!contains(b, p)) return { page: null, onDesktop: false }
    const work = this.o.host.display().workArea
    let onDesktop = false
    if (contains(work, p) && this.o.cg) {
      const now = Date.now()
      if (fresh || now - this.macWindows.at > MAC_WINDOWS_TTL_MS) this.macWindows = { at: now, list: this.o.cg.windows() }
      onDesktop = macOnDesktop(this.macWindows.list, p, process.pid)
    }
    return { page: { x: p.x - b.x, y: p.y - b.y }, onDesktop }
  }

  /** Windows：开 / 关 Raw Input 旁听 */
  private raw(on: boolean) {
    const w32 = this.o.w32
    if (!w32 || this.rawFailed || on === this.rawOn) return
    const target = this.o.host.helperHwnd()
    if (!target) return
    if (on && !this.rawHooked) {
      this.rawHooked = this.o.host.hookHelper(WM_INPUT, (_w, lParam) => this.onRaw(lParam))
    }
    const ok = w32.rawMouse(target, on)
    if (on && !ok) {
      // 注册失败：退回轮询（ADR-008：验证阶段可以先用轮询顶替）
      this.rawFailed = true
      this.buttonSource = 'poll'
      this.o.log.warn('desktop', 'Raw Input 注册失败，改用轮询按键')
      return
    }
    this.rawOn = on
    this.buttonSource = on ? 'raw' : 'poll'
    // 刚开 Raw Input 时按键状态以轮询为准，免得漏掉正按着的那次
    if (on) this.lastLeft = w32.leftDown()
  }

  private onRaw(lParam: Buffer) {
    const w32 = this.o.w32
    const win = this.o.host.window
    if (!w32 || !win) return
    const handle = lParam.length >= 8 ? Number(lParam.readBigUInt64LE(0)) : lParam.readUInt32LE(0)
    const flags = w32.rawButtons(handle)
    if (flags === null) return
    this.counts.rawEvents++
    if (flags & RI_MOUSE_LEFT_DOWN) this.send(this.tracker.button(true, this.sample(win)))
    if (flags & RI_MOUSE_LEFT_UP) this.send(this.tracker.button(false, this.sample(win)))
  }

  private send(events: PointerOut[]) {
    const win = this.o.host.window
    if (!win || events.length === 0) return
    for (const e of events) {
      this.counts[e.type]++
      if (this.mode === 'synthetic') {
        win.webContents.send(DESKTOP_CHANNEL, { kind: 'pointer', event: e })
        continue
      }
      const wc = win.webContents
      if (e.type === 'move') wc.sendInputEvent({ type: 'mouseMove', x: e.x, y: e.y })
      else if (e.type === 'leave') wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
      else wc.sendInputEvent({ type: e.type === 'down' ? 'mouseDown' : 'mouseUp', x: e.x, y: e.y, button: 'left', clickCount: 1 })
    }
  }
}

const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) })
