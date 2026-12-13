/**
 * 桌面画面什么时候播、什么时候停（12 号分支，ADR-008 第 4 节，SPEC-DS-10）。纯函数。
 *
 * 嵌进壁纸层以后页面的 visibilitychange 不可靠，Chromium 自己的遮挡判断也关掉了，
 * 所以由主进程每秒拍一次「本显示器上有哪些窗口」，交给 coveringWindow 判断桌面是不是被挡住了，
 * 再连同电源状态交给 playState 定播放 / 暂停 / 静态。
 */
import { area, intersect, type Rect } from './geometry'

/** 主进程看到的一个顶层窗口（Windows 来自 Win32，Mac 来自 CGWindowList） */
export interface VisibleWindow {
  /** Windows 是类名；Mac 是 `layer:<层级>` */
  cls: string
  rect: Rect
  /** 最小化了（Windows 的 IsIconic；Mac 上只列出屏幕上的窗口，总是 false） */
  minimized: boolean
  /** 被 DWM 隐藏（别的虚拟桌面、挂起的 UWP 应用） */
  cloaked: boolean
  /** 我们自己的窗口 */
  own: boolean
}

/** 桌面本身、任务栏这类窗口不算「挡住」 */
const SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'SHELLDLL_DefView'])

/** 盖住工作区多少算挡住：最大化窗口会超出显示器几个像素，全屏窗口正好盖满 */
export const COVER_RATIO = 0.95

/**
 * 本显示器上挡住桌面的窗口：可见、没最小化、没被隐藏，盖住工作区 ≥ 95%（最大化或全屏）。
 * 返回第一个这样的窗口（z 序从上到下），没有就是 null。
 */
export function coveringWindow(windows: VisibleWindow[], workArea: Rect): VisibleWindow | null {
  const need = area(workArea) * COVER_RATIO
  for (const w of windows) {
    if (w.own || w.minimized || w.cloaked || SHELL_CLASSES.has(w.cls)) continue
    if (area(intersect(w.rect, workArea)) >= need) return w
  }
  return null
}

export interface PlayInput {
  /** 托盘里点了「暂停」 */
  userPaused: boolean
  locked: boolean
  suspended: boolean
  /** 电池供电（台式机可以用模拟开关） */
  onBattery: boolean
  /** 本显示器上有最大化 / 全屏窗口 */
  covered: boolean
  /** 系统说有全屏程序在跑（Windows 的 SHQueryUserNotificationState：全屏 D3D、演示模式、忙） */
  fullscreenApp: boolean
}

export type PauseReason = 'suspended' | 'locked' | 'user' | 'covered' | 'fullscreen' | 'battery'

/** play：播视频；pause：视频停在当前帧（反正看不见）；static：换成静态画面，不再解码（电池） */
export type PlayState = { state: 'play'; reason: null } | { state: 'pause' | 'static'; reason: PauseReason }

export function playState(i: PlayInput): PlayState {
  if (i.suspended) return { state: 'pause', reason: 'suspended' }
  if (i.locked) return { state: 'pause', reason: 'locked' }
  if (i.userPaused) return { state: 'pause', reason: 'user' }
  if (i.covered) return { state: 'pause', reason: 'covered' }
  if (i.fullscreenApp) return { state: 'pause', reason: 'fullscreen' }
  if (i.onBattery) return { state: 'static', reason: 'battery' }
  return { state: 'play', reason: null }
}

export const PAUSE_REASON_TEXT: Record<PauseReason, string> = {
  suspended: '睡眠',
  locked: '锁屏',
  user: '手动暂停',
  covered: '被最大化窗口挡住',
  fullscreen: '有全屏程序',
  battery: '电池供电',
}

/**
 * 桌面是不是「露着」：给 11 号的「回到桌面」用。只有被挡住、全屏、锁屏、睡眠算不露；
 * 手动暂停、电池供电时画面停了，但桌面还是露着的。
 */
export function desktopVisible(i: PlayInput): boolean {
  return !i.suspended && !i.locked && !i.covered && !i.fullscreenApp
}
