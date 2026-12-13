/**
 * 桌面窗口的坐标换算（12 号分支，ADR-008 第 5 节）。纯函数，主进程和页面共用。
 *
 * 三种坐标：
 *   物理像素   Win32 的 GetCursorPos / GetWindowRect / SetWindowPos 都是它（Electron 是按显示器感知 DPI 的进程）
 *   屏幕 DIP   Electron 的 screen、BrowserWindow.getBounds、Mac 上 CoreGraphics 的窗口位置
 *   页面 CSS px 页面里的坐标 = sendInputEvent 要的坐标（页面缩放是 1）
 * 虚拟屏幕的原点是所有显示器拼起来的左上角：副屏在主屏左边或上边时，主屏的物理坐标是正的，虚拟屏原点是负的。
 */

export interface Point {
  x: number
  y: number
}
export interface Size {
  width: number
  height: number
}
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Win32 的 RECT（left / top / right / bottom）→ Rect */
export function fromLtrb(r: { left: number; top: number; right: number; bottom: number }): Rect {
  return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
}

export function contains(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height
}

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const r = Math.min(a.x + a.width, b.x + b.width)
  const bt = Math.min(a.y + a.height, b.y + b.height)
  return r > x && bt > y ? { x, y, width: r - x, height: bt - y } : null
}

export function area(r: Rect | null): number {
  return r ? r.width * r.height : 0
}

/**
 * 嵌进父窗口后，子窗口要摆的位置：屏幕上的目标矩形减去父窗口客户区左上角（都是物理像素）。
 * 经典布局的父窗口是壁纸层 WorkerW，新版是 Progman，它们都从虚拟屏幕原点开始，所以主屏在右边时 x 是正的。
 */
export function toParentClient(target: Rect, parentOrigin: Point): Rect {
  return { x: target.x - parentOrigin.x, y: target.y - parentOrigin.y, width: target.width, height: target.height }
}

/**
 * 屏幕上的一点（物理像素）→ 页面坐标（CSS px）。area 是页面在屏幕上的范围——**窗口的客户区**，不是整个窗口：
 * 12-13 Windows 实测，无边框窗口嵌进壁纸层后 Chromium 仍留着左右下各 7 px 的缩放边框，页面从客户区开始。
 * scale = 这个显示器的缩放（125% = 1.25）。
 */
export function screenToPage(p: Point, area: Rect, scale: number): Point {
  const s = scale > 0 ? scale : 1
  return { x: (p.x - area.x) / s, y: (p.y - area.y) / s }
}

/**
 * 页面坐标要除的缩放：优先用 Electron 报的显示器缩放（显示设置改了会跟着变）；
 * 嵌进 Explorer 的窗口后 GetDpiForWindow 会一直报 96（12-13 实测，125% 时也是），只在拿不到显示器缩放时用它。
 */
export function pageScale(displayScale: number | undefined, windowDpi: number): number {
  if (displayScale && displayScale > 0) return displayScale
  return windowDpi > 0 ? windowDpi / 96 : 1
}

/** 客户区比窗口小多少（物理像素）：嵌进去以后应该是 0，不是 0 说明还带着边框（画面边上会露出壁纸） */
export function clientInset(windowRect: Rect, client: Rect): { left: number; top: number; right: number; bottom: number } {
  return {
    left: client.x - windowRect.x,
    top: client.y - windowRect.y,
    right: windowRect.x + windowRect.width - (client.x + client.width),
    bottom: windowRect.y + windowRect.height - (client.y + client.height),
  }
}

/**
 * 视频铺满容器、按 cover 居中裁切（ADR-008 第 5 节：比例不是 16:9 时）。
 * 返回视频画面的显示大小和左上角（可能是负的 = 被裁掉的部分），以及视频像素 → 容器像素的比例。
 */
export function coverFit(container: Size, media: Size): Rect & { scale: number } {
  if (media.width <= 0 || media.height <= 0) return { x: 0, y: 0, width: container.width, height: container.height, scale: 1 }
  const scale = Math.max(container.width / media.width, container.height / media.height)
  const width = media.width * scale
  const height = media.height * scale
  return { x: (container.width - width) / 2, y: (container.height - height) / 2, width, height, scale }
}

/**
 * 工作区（避开任务栏 / 菜单栏和程序坞）在窗口里的位置：窗口铺满整个显示器，卡片锚在工作区右上角，不跟视频一起裁。
 * 返回卡片离窗口右边、上边各多少（CSS px）。
 */
export function workAreaInsets(display: Rect, workArea: Rect): { top: number; right: number; bottom: number; left: number } {
  return {
    top: Math.max(0, workArea.y - display.y),
    left: Math.max(0, workArea.x - display.x),
    right: Math.max(0, display.x + display.width - (workArea.x + workArea.width)),
    bottom: Math.max(0, display.y + display.height - (workArea.y + workArea.height)),
  }
}

/** 两个矩形是否一样（允许 tolerance 像素的误差，校验嵌入后的位置用） */
export function sameRect(a: Rect, b: Rect, tolerance = 1): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}
