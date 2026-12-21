/**
 * Windows 系统接口（12 号分支，ADR-008）：**整个项目里只有这个文件碰 Win32**。
 * 用 koffi 直接调 user32 / dwmapi / shell32，不用自己编译原生模块。不引用 electron。
 *
 * 只在 win32 上 loadWin32()；别的系统返回 null。句柄一律当数字（intptr_t）。
 * 判断逻辑（哪种布局、嵌得对不对、挡没挡住）不在这里，在 @shared/desktop 的纯函数里，这里只负责「拍快照」和「执行」。
 * 微软改了桌面层，只改这个文件和 tree.ts。
 */
import type Koffi from 'koffi'
import { loadKoffi } from './koffi'
import { fromLtrb, type Point, type Rect, type ShellTree, type VisibleWindow, type WinNode } from '@shared/desktop'

const WM_DESTROY = 0x0002
const WM_NCDESTROY = 0x0082
const GWL_STYLE = -16
const GWL_EXSTYLE = -20
const GW_HWNDNEXT = 2
const GW_CHILD = 5
const GA_ROOT = 2
const SWP_NOZORDER = 0x4
const SWP_NOACTIVATE = 0x10
const SWP_FRAMECHANGED = 0x20
const SWP_SHOWWINDOW = 0x40
const SMTO_NORMAL = 0
const LWA_ALPHA = 0x2
const DWMWA_CLOAKED = 14
const VK_LBUTTON = 0x01
const MONITOR_DEFAULTTOPRIMARY = 1
const SM_XVIRTUALSCREEN = 76
const RIDEV_REMOVE = 0x1
const RIDEV_INPUTSINK = 0x100
const RID_INPUT = 0x10000003
const RIM_TYPEMOUSE = 0
const WS_EX_TRANSPARENT = 0x20
const WS_EX_TOOLWINDOW = 0x80
/** WM_INPUT */
export const WM_INPUT = 0x00ff
/** RAWMOUSE.usButtonFlags 的左键位 */
export const RI_MOUSE_LEFT_DOWN = 0x1
export const RI_MOUSE_LEFT_UP = 0x2

/** Progman 生成壁纸层时允许等多久（毫秒） */
const SPAWN_TIMEOUT_MS = 1000

export interface Win32 {
  /** 桌面窗口树快照：顶层的 Progman、WorkerW 和 self（z 序从上到下），子窗口展开一层 */
  snapshot(self: number): ShellTree
  /** 顶层可见窗口（z 序从上到下），给遮挡判断用；跳过工具窗口和鼠标穿透的覆盖层 */
  topWindows(): VisibleWindow[]
  /** 主显示器的范围和工作区（物理像素） */
  primaryMonitor(): { rect: Rect; work: Rect }
  findProgman(): number
  /** 给 Progman 发 0x052C（ADR-008 第 2 节第 1 步）；返回发没发成功 */
  spawnWorkerW(progman: number): boolean
  /** 改成子窗口并挂到 parent 下：先改样式再 SetParent。返回 SetParent 之前的父窗口（0 = 失败） */
  adopt(self: number, parent: number, styles: { style: number; exStyle: number }, layered: boolean): number
  /** 摆位置：rect 是父窗口客户区里的坐标；insertAfter = 0 时不改 z 序 */
  place(self: number, rect: Rect, insertAfter: number): boolean
  /** 窗口客户区左上角在屏幕上的位置 */
  clientOrigin(hwnd: number): Point
  /** 客户区在屏幕上的范围（物理像素）：页面就画在这里 */
  clientRect(hwnd: number): Rect
  windowRect(hwnd: number): Rect
  /** 同步补发本进程壁纸窗口缺失的 WM_DESTROY。 */
  notifyDestroy(hwnd: number): void
  isWindow(hwnd: number): boolean
  styles(hwnd: number): { style: number; exStyle: number }
  dpi(hwnd: number): number
  cursor(): Point
  /** 光标正下方的窗口类名，以及它的顶层窗口 */
  hitTest(p: Point): { cls: string; root: number }
  leftDown(): boolean
  /** SHQueryUserNotificationState：2 忙（全屏）、3 全屏 D3D、4 演示模式 */
  notificationState(): number
  registerMessage(name: string): number
  /** 打开 / 关掉 Raw Input 鼠标旁听（RIDEV_INPUTSINK，窗口不在前台也收得到）；target 是接 WM_INPUT 的窗口 */
  rawMouse(target: number, on: boolean): boolean
  /** WM_INPUT 的 lParam（HRAWINPUT）→ 鼠标按键标志；不是鼠标返回 null */
  rawButtons(handle: number): number | null
  className(hwnd: number): string
}

let cached: Win32 | null | undefined

export function loadWin32(): Win32 | null {
  if (cached !== undefined) return cached
  const koffi = process.platform === 'win32' ? loadKoffi() : null
  cached = koffi ? bind(koffi) : null
  return cached
}

function bind(koffi: typeof Koffi): Win32 {
  const user32 = koffi.load('user32.dll')
  const dwmapi = koffi.load('dwmapi.dll')
  const shell32 = koffi.load('shell32.dll')

  koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' })
  koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' })
  koffi.struct('MONITORINFO', { cbSize: 'uint32_t', rcMonitor: 'RECT', rcWork: 'RECT', dwFlags: 'uint32_t' })
  koffi.struct('RAWINPUTDEVICE', { usUsagePage: 'uint16_t', usUsage: 'uint16_t', dwFlags: 'uint32_t', hwndTarget: 'intptr_t' })

  const FindWindowW = user32.func('intptr_t __stdcall FindWindowW(const char16_t *cls, const char16_t *name)')
  const GetTopWindow = user32.func('intptr_t __stdcall GetTopWindow(intptr_t hWnd)')
  const GetWindow = user32.func('intptr_t __stdcall GetWindow(intptr_t hWnd, uint32_t cmd)')
  const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t hWnd, void *buf, int n)')
  const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t hWnd, _Out_ RECT *rect)')
  const ClientToScreen = user32.func('bool __stdcall ClientToScreen(intptr_t hWnd, _Inout_ POINT *pt)')
  const GetClientRect = user32.func('bool __stdcall GetClientRect(intptr_t hWnd, _Out_ RECT *rect)')
  const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hWnd, int index)')
  const SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hWnd, int index, intptr_t value)')
  const SetParent = user32.func('intptr_t __stdcall SetParent(intptr_t child, intptr_t parent)')
  const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)')
  const SetLayeredWindowAttributes = user32.func('bool __stdcall SetLayeredWindowAttributes(intptr_t hWnd, uint32_t key, uint8_t alpha, uint32_t flags)')
  const IsWindow = user32.func('bool __stdcall IsWindow(intptr_t hWnd)')
  const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hWnd)')
  const IsIconic = user32.func('bool __stdcall IsIconic(intptr_t hWnd)')
  const SendMessageW = user32.func('intptr_t __stdcall SendMessageW(intptr_t hWnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
  const SendMessageTimeoutW = user32.func(
    'intptr_t __stdcall SendMessageTimeoutW(intptr_t hWnd, uint32_t msg, uintptr_t wParam, intptr_t lParam, uint32_t flags, uint32_t timeout, _Out_ uintptr_t *result)',
  )
  const RegisterWindowMessageW = user32.func('uint32_t __stdcall RegisterWindowMessageW(const char16_t *name)')
  const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *pt)')
  const WindowFromPoint = user32.func('intptr_t __stdcall WindowFromPoint(POINT pt)')
  const GetAncestor = user32.func('intptr_t __stdcall GetAncestor(intptr_t hWnd, uint32_t flags)')
  const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int key)')
  const MonitorFromPoint = user32.func('intptr_t __stdcall MonitorFromPoint(POINT pt, uint32_t flags)')
  const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(intptr_t mon, _Inout_ MONITORINFO *info)')
  const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)')
  const GetDpiForWindow = user32.func('uint32_t __stdcall GetDpiForWindow(intptr_t hWnd)')
  const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hWnd, _Out_ uint32_t *pid)')
  const RegisterRawInputDevices = user32.func('bool __stdcall RegisterRawInputDevices(RAWINPUTDEVICE *devices, uint32_t n, uint32_t size)')
  const GetRawInputData = user32.func(
    'uint32_t __stdcall GetRawInputData(intptr_t raw, uint32_t cmd, void *data, _Inout_ uint32_t *size, uint32_t header)',
  )
  const DwmGetWindowAttribute = dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(intptr_t hWnd, uint32_t attr, _Out_ int32_t *value, uint32_t size)')
  const SHQueryUserNotificationState = shell32.func('int32_t __stdcall SHQueryUserNotificationState(_Out_ int32_t *state)')

  const num = (v: unknown) => Number(v ?? 0)
  const classBuf = Buffer.alloc(512)
  const className = (h: number): string => {
    const n = GetClassNameW(h, classBuf, 256) as number
    return n > 0 ? classBuf.toString('utf16le', 0, n * 2) : ''
  }
  const windowRect = (h: number): Rect => {
    const r = { left: 0, top: 0, right: 0, bottom: 0 }
    GetWindowRect(h, r)
    return fromLtrb(r)
  }
  const styles = (h: number) => ({
    style: num(GetWindowLongPtrW(h, GWL_STYLE)) >>> 0,
    exStyle: num(GetWindowLongPtrW(h, GWL_EXSTYLE)) >>> 0,
  })
  const nodeOf = (h: number): WinNode => ({
    hwnd: h,
    cls: className(h),
    rect: windowRect(h),
    ...styles(h),
    visible: !!IsWindowVisible(h),
  })
  const children = (parent: number): WinNode[] => {
    const out: WinNode[] = []
    for (let c = num(GetWindow(parent, GW_CHILD)); c && out.length < 64; c = num(GetWindow(c, GW_HWNDNEXT))) out.push(nodeOf(c))
    return out
  }
  const primaryMonitor = () => {
    const mon = num(MonitorFromPoint({ x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY))
    const zero = () => ({ left: 0, top: 0, right: 0, bottom: 0 })
    const info = { cbSize: koffi.sizeof('MONITORINFO'), rcMonitor: zero(), rcWork: zero(), dwFlags: 0 }
    GetMonitorInfoW(mon, info)
    return { rect: fromLtrb(info.rcMonitor), work: fromLtrb(info.rcWork) }
  }
  const virtualScreen = (): Rect => ({
    x: GetSystemMetrics(SM_XVIRTUALSCREEN) as number,
    y: GetSystemMetrics(SM_XVIRTUALSCREEN + 1) as number,
    width: GetSystemMetrics(SM_XVIRTUALSCREEN + 2) as number,
    height: GetSystemMetrics(SM_XVIRTUALSCREEN + 3) as number,
  })
  const ownPid = process.pid

  return {
    snapshot(self) {
      const top: WinNode[] = []
      for (let h = num(GetTopWindow(0)); h; h = num(GetWindow(h, GW_HWNDNEXT))) {
        const cls = className(h)
        if (cls !== 'Progman' && cls !== 'WorkerW' && h !== self) continue
        const n = nodeOf(h)
        if (cls === 'Progman' || cls === 'WorkerW') n.children = children(h)
        top.push(n)
      }
      return { top, primary: primaryMonitor().rect, virtualScreen: virtualScreen() }
    },

    topWindows() {
      const out: VisibleWindow[] = []
      for (let h = num(GetTopWindow(0)); h; h = num(GetWindow(h, GW_HWNDNEXT))) {
        if (!IsWindowVisible(h)) continue
        const { exStyle } = styles(h)
        if (exStyle & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT)) continue
        const cloaked = [0]
        DwmGetWindowAttribute(h, DWMWA_CLOAKED, cloaked, 4)
        const pid = [0]
        GetWindowThreadProcessId(h, pid)
        out.push({ cls: className(h), rect: windowRect(h), minimized: !!IsIconic(h), cloaked: cloaked[0] !== 0, own: pid[0] === ownPid })
      }
      return out
    },

    primaryMonitor,

    findProgman: () => num(FindWindowW('Progman', null)),

    spawnWorkerW(progman) {
      const result = [0]
      return num(SendMessageTimeoutW(progman, 0x052c, 0xd, 0x1, SMTO_NORMAL, SPAWN_TIMEOUT_MS, result)) !== 0
    },

    adopt(self, parent, st, layered) {
      SetWindowLongPtrW(self, GWL_STYLE, st.style)
      SetWindowLongPtrW(self, GWL_EXSTYLE, st.exStyle)
      if (layered) SetLayeredWindowAttributes(self, 0, 255, LWA_ALPHA)
      return num(SetParent(self, parent))
    },

    place(self, r, insertAfter) {
      const flags = SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW | (insertAfter ? 0 : SWP_NOZORDER)
      return !!SetWindowPos(self, insertAfter, r.x, r.y, r.width, r.height, flags)
    },

    clientOrigin(h) {
      const p = { x: 0, y: 0 }
      ClientToScreen(h, p)
      return p
    },
    clientRect(h) {
      const p = { x: 0, y: 0 }
      ClientToScreen(h, p)
      const r = { left: 0, top: 0, right: 0, bottom: 0 }
      GetClientRect(h, r)
      return { x: p.x, y: p.y, width: r.right - r.left, height: r.bottom - r.top }
    },
    windowRect,
    notifyDestroy(h) {
      SendMessageW(h, WM_DESTROY, 0, 0)
    },
    isWindow: (h) => !!IsWindow(h),
    styles,
    dpi: (h) => (GetDpiForWindow(h) as number) || 96,
    cursor() {
      const p = { x: 0, y: 0 }
      GetCursorPos(p)
      return p
    },
    hitTest(p) {
      const h = num(WindowFromPoint(p))
      return { cls: h ? className(h) : '', root: h ? num(GetAncestor(h, GA_ROOT)) : 0 }
    },
    leftDown: () => ((GetAsyncKeyState(VK_LBUTTON) as number) & 0x8000) !== 0,
    notificationState() {
      const s = [0]
      return (SHQueryUserNotificationState(s) as number) === 0 ? s[0]! : 0
    },
    registerMessage: (name) => RegisterWindowMessageW(name) as number,
    rawMouse(target, on) {
      const dev = { usUsagePage: 1, usUsage: 2, dwFlags: on ? RIDEV_INPUTSINK : RIDEV_REMOVE, hwndTarget: on ? target : 0 }
      return !!RegisterRawInputDevices(dev, 1, koffi.sizeof('RAWINPUTDEVICE'))
    },
    rawButtons(handle) {
      const buf = Buffer.alloc(64)
      const size = [buf.length]
      // RAWINPUTHEADER 在 64 位上是 24 字节：dwType(4) dwSize(4) hDevice(8) wParam(8)
      const n = GetRawInputData(handle, RID_INPUT, buf, size, 24) as number
      if (n === 0xffffffff || n < 32) return null
      if (buf.readUInt32LE(0) !== RIM_TYPEMOUSE) return null
      // RAWMOUSE：usFlags(2) + 对齐(2) + usButtonFlags(2) + usButtonData(2) …
      return buf.readUInt16LE(24 + 4)
    },
    className,
  }
}

/** Electron 的 getNativeWindowHandle()（Buffer）→ 句柄数字 */
export function hwndOf(handle: Buffer): number {
  return handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0)
}


/**
 * Explorer 被强制结束时，跨进程挂载的子窗口可能只收到 WM_NCDESTROY。
 * Electron 45 的窗口清理依赖先收到 WM_DESTROY。必须在最后一条消息交给
 * Electron 之前同步补齐，不能延后到 closed（届时 HWND 已失效）。
 * 每个壁纸窗口单独记录，正常关闭不补发。
 */
export function guardWallpaperDestroy(
  win: { hookWindowMessage(msg: number, listener: () => void): void },
  notifyDestroy: () => void,
): void {
  let notified = false
  win.hookWindowMessage(WM_DESTROY, () => {
    notified = true
  })
  win.hookWindowMessage(WM_NCDESTROY, () => {
    if (notified) return
    notified = true
    notifyDestroy()
  })
}
