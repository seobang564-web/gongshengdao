/**
 * 桌面浮层窗口的位置（14 号分支）：纯计算，主进程 desktop/popup.ts 用。
 * 桌面页铺满主显示器，页面坐标（CSS px = DIP）+ 主显示器左上角 = 屏幕坐标；放在锚点的哪一边，再夹进工作区（留 8 px）。
 */
import type { PopupAnchor } from './index'

export const POPUP_GAP = 12

/** 浮层的位置（纯计算，测试用）：anchor 在页面坐标里，origin 是主显示器左上角，work 是工作区 */
export function popupBounds(
  anchor: PopupAnchor,
  size: { width: number; height: number },
  origin: { x: number; y: number },
  work: { x: number; y: number; width: number; height: number },
): { x: number; y: number; width: number; height: number } {
  const ax = origin.x + anchor.x
  const ay = origin.y + anchor.y
  let x: number
  let y: number
  if (anchor.side === 'left') {
    x = ax - size.width - POPUP_GAP
    y = ay
  } else if (anchor.side === 'right') {
    x = ax + anchor.width + POPUP_GAP
    y = ay
  } else if (anchor.side === 'above') {
    x = ax + anchor.width / 2 - size.width / 2
    y = ay - size.height - POPUP_GAP
  } else {
    x = ax + anchor.width / 2 - size.width / 2
    y = ay + anchor.height + POPUP_GAP
  }
  x = Math.max(work.x + 8, Math.min(work.x + work.width - size.width - 8, x))
  y = Math.max(work.y + 8, Math.min(work.y + work.height - size.height - 8, y))
  return { x: Math.round(x), y: Math.round(y), width: Math.round(size.width), height: Math.round(size.height) }
}
