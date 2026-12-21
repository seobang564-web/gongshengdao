/**
 * 桌面浮层窗口（14 号分支）：要打字 / 要确认的东西弹在桌面图标「上面」的一个小窗口里。
 *
 * 为什么：桌面页嵌在壁纸层（12 号），在桌面图标下面、也拿不到键盘焦点——125% 缩放时图标会盖住「整个写完了吗」确认框，
 * 而且那个框要填分钟数（13 号 Windows 复测发现）。所以「整个写完了吗」、重排确认卡、点人物的小输入条都放这里：
 * 无边框、透明、不进任务栏的普通顶层窗口，摆在卡片旁边 / 人物头顶，能拿到焦点；答完或点别处就关。
 * 同一时间只有一个；新的顶掉旧的（旧的当作关掉了）。
 *
 * 位置：桌面页铺满主显示器（12 号），页面坐标（CSS px = DIP）+ 主显示器左上角 = 屏幕坐标；再夹在工作区里。
 */
import { BrowserWindow, screen } from 'electron'
import { popupBounds, type PopupAnchor, type PopupClosed, type PopupRequest } from '@shared/desktop'
import type { Logger } from '../log/logger'

const WIDTH: Record<PopupRequest['kind'], number> = { finish: 400, reschedule: 440, chat: 460 }

export interface PopupOptions {
  preload: string
  prepare: (win: BrowserWindow, route: string) => void
  log: Logger
  /** 关掉了：告诉桌面页（重排确认的结果、重读待办） */
  onClosed: (c: PopupClosed) => void
  /** 开了：告诉桌面页 */
  onOpened?: (req: PopupRequest) => void
}

export class DesktopPopup {
  private win: BrowserWindow | null = null
  private req: PopupRequest | null = null
  private anchor: PopupAnchor | null = null
  private result: PopupClosed['result'] = 'closed'

  constructor(private o: PopupOptions) {}

  get window(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }

  open(req: PopupRequest, anchor: PopupAnchor): void {
    this.close()
    this.req = req
    this.anchor = anchor
    this.result = 'closed'
    const size = { width: WIDTH[req.kind], height: req.kind === 'chat' ? 120 : 260 }
    const win = new BrowserWindow({
      ...this.bounds(size),
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: { preload: this.o.preload, spellcheck: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
    })
    this.win = win
    win.once('ready-to-show', () => {
      win.show()
      win.focus()
    })
    // 点了别处：输入条直接关；确认框也关（「整个写完了吗」不回答 = 待确认，重排卡不选 = 放弃）
    win.on('blur', () => setTimeout(() => this.win === win && !win.isDestroyed() && win.close(), 150))
    win.on('closed', () => {
      if (this.win !== win) return
      const kind = this.req?.kind ?? 'chat'
      this.win = null
      this.req = null
      this.o.log.info('desktop', '浮层关了', { kind, result: this.result })
      this.o.onClosed({ kind, result: this.result })
    })
    this.o.prepare(win, '/popup')
    this.o.onOpened?.(req)
    this.o.log.info('desktop', '浮层', { kind: req.kind })
  }

  /** 浮层页面要内容 */
  get(): PopupRequest | null {
    return this.req
  }

  /** 浮层页面按内容高度改大小（位置跟着重算） */
  resize(height: number): void {
    const w = this.window
    if (!w || !this.req) return
    const h = Math.max(60, Math.min(720, Math.ceil(height)))
    w.setBounds(this.bounds({ width: WIDTH[this.req.kind], height: h }))
  }

  /** 浮层页面答完了 */
  done(result: PopupClosed['result']): void {
    this.result = result
    this.window?.close()
  }

  /** 从外面关（新的顶掉旧的、停桌面窗口）：马上报「关了」再关窗口，不等 closed 事件（那时 this.win 已经换成新的了） */
  close(): void {
    const w = this.window
    if (!w) return
    const kind = this.req?.kind ?? 'chat'
    const result = this.result
    this.win = null
    this.req = null
    this.o.log.info('desktop', '浮层关了', { kind, result })
    this.o.onClosed({ kind, result })
    w.close()
  }

  private bounds(size: { width: number; height: number }) {
    const d = screen.getPrimaryDisplay()
    return popupBounds(this.anchor ?? { x: d.workArea.width / 2, y: d.workArea.height / 2, width: 0, height: 0, side: 'below' }, size, { x: d.bounds.x, y: d.bounds.y }, d.workArea)
  }
}
