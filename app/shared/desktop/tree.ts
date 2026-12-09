/**
 * Windows 桌面窗口树：判断是哪种布局、该嵌到哪里、嵌完对不对（12 号分支，ADR-008 第 2 节）。
 *
 * 纯函数：主进程用 Win32 拍一张「快照」（只有类名、句柄、位置、样式，不记窗口标题），交给这里判断。
 * 测试用手写的树和验证工具从真机录下来的树（tests/fixtures/desktop/）。
 *
 * 两种布局（看窗口树判断，不看系统版本号）：
 *   经典（Win10、Win11 23H2 及以前）  SHELLDLL_DefView 在一个顶层 WorkerW 里；z 序在它后面的下一个大 WorkerW 是壁纸层
 *                                       → 我们的窗口改成子窗口，SetParent 到那个 WorkerW
 *   新版（Win11 24H2 起）              SHELLDLL_DefView 直接是 Progman 的子窗口，Progman 带 WS_EX_NOREDIRECTIONBITMAP，
 *                                       系统的 WorkerW 也是 Progman 的子窗口
 *                                       → 我们的窗口加 WS_EX_LAYERED、改成子窗口，SetParent 到 Progman，z 序插在 DefView 正下面
 * 还没有壁纸层（DefView 在 Progman 里、Progman 又没有新版的特征）时要先给 Progman 发一次 0x052C。
 */
import { area, intersect, sameRect, type Rect } from './geometry'

// —— Win32 常量（样式位都按无符号 32 位算） ——
export const WS_CHILD = 0x40000000
export const WS_POPUP = 0x80000000
export const WS_VISIBLE = 0x10000000
export const WS_CAPTION = 0x00c00000
export const WS_THICKFRAME = 0x00040000
export const WS_SYSMENU = 0x00080000
export const WS_MINIMIZEBOX = 0x00020000
export const WS_MAXIMIZEBOX = 0x00010000
export const WS_EX_TOOLWINDOW = 0x00000080
export const WS_EX_LAYERED = 0x00080000
export const WS_EX_APPWINDOW = 0x00040000
export const WS_EX_NOREDIRECTIONBITMAP = 0x00200000
export const WS_EX_NOACTIVATE = 0x08000000

/** 让 Progman 生成壁纸层的消息（未公开，Wallpaper Engine、Lively 都用它） */
export const SPAWN_WORKERW_MSG = 0x052c

/** 窗口树上的一个窗口。hwnd 用数字（句柄的值），rect 是屏幕物理像素 */
export interface WinNode {
  hwnd: number
  cls: string
  rect: Rect
  style: number
  exStyle: number
  visible: boolean
  /** 子窗口，z 序从上到下；只展开 Progman、WorkerW 这几个 */
  children?: WinNode[]
}

/** 一张桌面窗口树的快照 */
export interface ShellTree {
  /** 顶层的 Progman、WorkerW（以及我们自己的窗口，如果还是顶层），z 序从上到下 */
  top: WinNode[]
  /** 主显示器（物理像素） */
  primary: Rect
  virtualScreen: Rect
}

export type Layout =
  | { kind: 'classic'; host: number; wallpaper: number }
  | { kind: 'raised'; progman: number; defView: number; workerW: number | null }
  | { kind: 'spawn'; reason: string }
  | { kind: 'none'; reason: string }

const hasChild = (n: WinNode, cls: string) => (n.children ?? []).some((c) => c.cls === cls)
const childOf = (n: WinNode, cls: string) => (n.children ?? []).find((c) => c.cls === cls) ?? null
const u32 = (v: number) => v >>> 0

/** 小的辅助 WorkerW 不算壁纸层：至少要盖住主显示器的一半 */
function bigEnough(n: WinNode, primary: Rect): boolean {
  return area(intersect(n.rect, primary)) >= area(primary) * 0.5
}

/**
 * 判断布局。spawned = 这次已经发过 0x052C（还是找不到就不再发，免得把壁纸层撤掉）。
 */
export function detectLayout(tree: ShellTree, spawned = false): Layout {
  const progman = tree.top.find((n) => n.cls === 'Progman')
  if (!progman) return { kind: 'none', reason: 'no_progman' }
  const host = tree.top.find((n) => hasChild(n, 'SHELLDLL_DefView'))
  if (!host) return { kind: 'none', reason: 'no_defview' }

  if (host.cls === 'Progman') {
    const defView = childOf(host, 'SHELLDLL_DefView')!
    const kids = host.children ?? []
    const dv = kids.indexOf(defView)
    // 系统的 WorkerW 子窗口在 DefView 下面
    const workerW = kids.slice(dv + 1).find((c) => c.cls === 'WorkerW') ?? kids.find((c) => c.cls === 'WorkerW') ?? null
    if (workerW) return { kind: 'raised', progman: host.hwnd, defView: defView.hwnd, workerW: workerW.hwnd }
    // 2026-12-04 实机：24H2 的 Explorer 刚（重新）启动时 Progman 已经带 WS_EX_NOREDIRECTIONBITMAP，
    // 但还没有 WorkerW 子窗口——这时壁纸由 Explorer 自己画在最上面，嵌进去也看不见。要先发 0x052C 把壁纸层建出来
    if (!spawned) return { kind: 'spawn', reason: 'defview_in_progman' }
    if ((u32(host.exStyle) & WS_EX_NOREDIRECTIONBITMAP) !== 0) {
      // 发过还是没有：照新版布局嵌，校验会报 no_wallpaper_layer（启动时据此退回普通窗口）
      return { kind: 'raised', progman: host.hwnd, defView: defView.hwnd, workerW: null }
    }
    return { kind: 'none', reason: 'defview_in_progman_after_spawn' }
  }

  // 经典：DefView 在顶层 WorkerW 里，z 序在它后面的下一个大 WorkerW 是壁纸层
  const i = tree.top.indexOf(host)
  const wallpaper = tree.top.slice(i + 1).find((n) => n.cls === 'WorkerW' && bigEnough(n, tree.primary))
  if (wallpaper) return { kind: 'classic', host: host.hwnd, wallpaper: wallpaper.hwnd }
  return spawned ? { kind: 'none', reason: 'no_wallpaper_workerw' } : { kind: 'spawn', reason: 'no_wallpaper_workerw' }
}

/** 嵌入时的样式：去掉标题栏、边框、弹出窗口位，改成子窗口；新版布局再加分层 */
export function embedStyles(style: number, exStyle: number, layered: boolean): { style: number; exStyle: number } {
  const drop = WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX
  const s = u32((u32(style) & u32(~drop)) | WS_CHILD)
  let ex = u32(exStyle) & u32(~WS_EX_APPWINDOW)
  ex = u32(ex | WS_EX_NOACTIVATE)
  if (layered) ex = u32(ex | WS_EX_LAYERED)
  return { style: s, exStyle: ex }
}

/** 在树里找一个窗口（顶层或子窗口），连同它的父窗口 */
export function findNode(tree: ShellTree, hwnd: number): { node: WinNode; parent: WinNode | null } | null {
  for (const t of tree.top) {
    if (t.hwnd === hwnd) return { node: t, parent: null }
    for (const c of t.children ?? []) if (c.hwnd === hwnd) return { node: c, parent: t }
  }
  return null
}

export type EmbedProblem =
  | 'missing'
  | 'wrong_parent'
  | 'hidden'
  | 'wrong_rect'
  | 'above_icons'
  | 'below_workerw'
  /** 新版布局发过 0x052C 仍没有系统的 WorkerW 子窗口：Explorer 自己画壁纸，嵌进去看不见 */
  | 'no_wallpaper_layer'

/**
 * 嵌入后校验（ADR-008 第 2 节第 4 步）：父窗口对不对、看不看得见、有没有盖住目标范围、z 序对不对。
 * target 是窗口应该在的屏幕矩形（物理像素）。返回问题列表，空 = 没问题。
 */
export function verifyEmbed(tree: ShellTree, self: number, layout: Layout, target: Rect): EmbedProblem[] {
  const found = findNode(tree, self)
  if (!found) return ['missing']
  const problems: EmbedProblem[] = []
  const expectParent = layout.kind === 'classic' ? layout.wallpaper : layout.kind === 'raised' ? layout.progman : null
  if (expectParent === null || found.parent?.hwnd !== expectParent) problems.push('wrong_parent')
  if (!found.node.visible) problems.push('hidden')
  if (!sameRect(found.node.rect, target, 2)) problems.push('wrong_rect')
  if (layout.kind === 'raised' && found.parent?.hwnd === layout.progman) {
    const kids = found.parent.children ?? []
    const me = kids.findIndex((c) => c.hwnd === self)
    const dv = kids.findIndex((c) => c.hwnd === layout.defView)
    const ww = layout.workerW === null ? -1 : kids.findIndex((c) => c.hwnd === layout.workerW)
    // z 序从上到下：DefView（图标）在我们上面，系统 WorkerW 在我们下面
    if (dv >= 0 && me < dv) problems.push('above_icons')
    if (ww >= 0 && me > ww) problems.push('below_workerw')
  }
  if (layout.kind === 'raised' && layout.workerW === null) problems.push('no_wallpaper_layer')
  return problems
}

/** 日志 / 证据里的一行：布局是哪种 */
export function layoutText(l: Layout): string {
  switch (l.kind) {
    case 'classic':
      return `经典布局（壁纸层 WorkerW 0x${l.wallpaper.toString(16)}）`
    case 'raised':
      return `新版布局（Progman 0x${l.progman.toString(16)}，DefView 0x${l.defView.toString(16)}）`
    case 'spawn':
      return `还没有壁纸层（${l.reason}）`
    case 'none':
      return `找不到嵌入位置（${l.reason}）`
  }
}
