/**
 * 鼠标转发（12 号分支，ADR-008 第 3 节）：壁纸层收不到鼠标，主进程旁听后送进页面。纯逻辑。
 *
 * 主进程约 30 Hz 采一次样（光标在页面里的位置 + 光标正下方是不是桌面），左键按下 / 抬起来自 Raw Input
 * （Windows）或轮询按键状态；PointerTracker 把它们变成要送进页面的事件：
 *   move   光标在桌面上、位置变了
 *   leave  光标离开桌面（被别的窗口挡住、移出这块屏幕）
 *   down   光标在桌面上时左键按下
 *   up     之前转发过 down 的左键抬起（在哪抬起都转发，免得页面以为一直按着）
 * 只转发移动和左键：右键留给桌面右键菜单，键盘不转发，滚轮先不做。
 */
import { contains, type Point, type Rect } from './geometry'

/** Windows：WindowFromPoint 拿到的窗口类名是这几个 = 光标下面是桌面（图标列表、壁纸层） */
export const DESKTOP_CLASSES: readonly string[] = ['SysListView32', 'SHELLDLL_DefView', 'WorkerW', 'Progman']

export function isDesktopClass(cls: string): boolean {
  return DESKTOP_CLASSES.includes(cls)
}

/** Mac：CGWindowList 里的一个窗口（只有位置、层级、进程，不读标题和内容） */
export interface MacWindow {
  layer: number
  rect: Rect
  pid: number
  alpha: number
}

/** 程序坞的层级：它有一个盖满整个屏幕的窗口（大部分透明），不能算挡住；程序坞本身在工作区外面，由工作区判断排除 */
export const MAC_DOCK_LAYER = 20

/**
 * Mac：光标处有没有别的窗口挡着。层级 ≥ 0 的是普通窗口、菜单、菜单栏；桌面图标和壁纸都是负的。
 * 完全透明的（alpha 0）、程序坞那一层、自己进程的不算。菜单栏和程序坞所在的地方在工作区外面，调用方另外排除。
 */
export function macOnDesktop(windows: MacWindow[], p: Point, ownPid: number): boolean {
  return !windows.some((w) => w.layer >= 0 && w.layer !== MAC_DOCK_LAYER && w.alpha > 0 && w.pid !== ownPid && contains(w.rect, p))
}

export interface PointerSample {
  /** 光标在页面里的坐标（CSS px）；光标不在这块窗口上是 null */
  page: Point | null
  /** 光标正下方是桌面，没被别的窗口挡住 */
  onDesktop: boolean
}

export type PointerOut =
  | { type: 'move'; x: number; y: number }
  | { type: 'leave' }
  | { type: 'down'; x: number; y: number }
  | { type: 'up'; x: number; y: number }

export class PointerTracker {
  private inside = false
  private last: Point | null = null
  private pressed = false

  /** 现在光标在不在桌面上（转发器据此决定开不开 Raw Input） */
  get active(): boolean {
    return this.inside
  }

  /** 每次采样调一次 */
  sample(s: PointerSample): PointerOut[] {
    const here = s.onDesktop && s.page ? s.page : null
    const out: PointerOut[] = []
    if (here) {
      if (!this.inside || !this.last || this.last.x !== here.x || this.last.y !== here.y) out.push({ type: 'move', x: here.x, y: here.y })
      this.inside = true
      this.last = here
    } else if (this.inside) {
      // 按着左键拖出桌面：先补一个抬起，页面里不会卡在「按着」
      if (this.pressed && this.last) out.push({ type: 'up', x: this.last.x, y: this.last.y })
      this.pressed = false
      out.push({ type: 'leave' })
      this.inside = false
    }
    return out
  }

  /** 左键按下 / 抬起（s 是这一刻的采样） */
  button(down: boolean, s: PointerSample): PointerOut[] {
    const out = this.sample(s)
    if (down) {
      if (this.inside && this.last && !this.pressed) {
        this.pressed = true
        out.push({ type: 'down', x: this.last.x, y: this.last.y })
      }
    } else if (this.pressed) {
      this.pressed = false
      const at = this.last ?? { x: 0, y: 0 }
      out.push({ type: 'up', x: at.x, y: at.y })
    }
    return out
  }

  /** 转发器停掉时（被挡住、切到普通窗口）：该补的抬起、移出补上 */
  reset(): PointerOut[] {
    return this.sample({ page: null, onDesktop: false })
  }
}
