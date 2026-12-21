/**
 * 把窗口嵌进 Windows 桌面壁纸层（ADR-008 第 2 节）。不引用 electron：Win32 从参数传进来，判断全交给 @shared/desktop。
 *
 *   1. 拍窗口树 → 判断布局；还没有壁纸层（经典：壁纸层 WorkerW；新版：Progman 里的 WorkerW 子窗口）就给 Progman
 *      发一次 0x052C，再拍（最多等 2 秒），不重复发
 *   2. 改样式（子窗口；新版布局加分层）→ SetParent → 按父窗口客户区摆到主显示器的位置（新版布局插在 DefView 下面）
 *   3. 再拍一次校验：父窗口、可见、位置、z 序
 * 结果连同前后两张快照返回，验证工具直接写进证据。
 */
import {
  clientInset,
  detectLayout,
  embedStyles,
  toParentClient,
  verifyEmbed,
  type EmbedProblem,
  type Layout,
  type Rect,
  type ShellTree,
} from '@shared/desktop'
import type { Win32 } from './win32'

/** 新版布局的样式组合：layered（ADR 的做法）不行时验证工具再试 plain */
export type EmbedVariant = 'layered' | 'plain'

export interface EmbedReport {
  ok: boolean
  layout: Layout
  /** 这次发了 0x052C */
  spawned: boolean
  variant: EmbedVariant
  problems: EmbedProblem[]
  /** 主显示器（物理像素），窗口应该盖住的范围 */
  target: Rect
  before: ShellTree
  after: ShellTree | null
  /** 嵌好以后客户区比窗口小多少（物理像素）；不是 0 = 窗口还带着边框，画面边上会露出壁纸 */
  inset: { left: number; top: number; right: number; bottom: number } | null
  ms: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function embedWallpaper(w32: Win32, self: number, variant: EmbedVariant = 'layered', now = () => Date.now()): Promise<EmbedReport> {
  const t0 = now()
  const before = w32.snapshot(self)
  let layout = detectLayout(before)
  let spawned = false
  if (layout.kind === 'spawn') {
    spawned = w32.spawnWorkerW(w32.findProgman())
    // 等 Explorer 把壁纸层建出来（最多 2 秒）；新版布局要等到 WorkerW 子窗口出现
    for (let i = 0; i < 20; i++) {
      await sleep(100)
      layout = detectLayout(w32.snapshot(self), true)
      if (layout.kind === 'classic' || (layout.kind === 'raised' && layout.workerW !== null)) break
    }
  }
  const target = w32.primaryMonitor().rect
  const base = { spawned, variant, target, before }
  if ((layout.kind !== 'classic' && layout.kind !== 'raised') || !w32.isWindow(self)) {
    return { ...base, ok: false, layout, problems: ['missing'], after: null, inset: null, ms: now() - t0 }
  }
  place(w32, self, layout, variant, target)
  const after = w32.snapshot(self)
  const problems = verifyEmbed(after, self, layout, target)
  const inset = clientInset(w32.windowRect(self), w32.clientRect(self))
  return { ...base, ok: problems.length === 0, layout, problems, after, inset, ms: now() - t0 }
}

/** 改样式、换父窗口、摆位置（重新摆 z 序也走这里） */
export function place(w32: Win32, self: number, layout: Layout, variant: EmbedVariant, target: Rect): void {
  if (layout.kind !== 'classic' && layout.kind !== 'raised') return
  const parent = layout.kind === 'classic' ? layout.wallpaper : layout.progman
  const layered = layout.kind === 'raised' && variant === 'layered'
  const cur = w32.styles(self)
  w32.adopt(self, parent, embedStyles(cur.style, cur.exStyle, layered), layered)
  const rect = toParentClient(target, w32.clientOrigin(parent))
  w32.place(self, rect, layout.kind === 'raised' ? layout.defView : 0)
}

/** 定时自检：还嵌着吗、位置和 z 序对吗 */
export function checkEmbed(w32: Win32, self: number, layout: Layout): EmbedProblem[] {
  if (!w32.isWindow(self)) return ['missing']
  return verifyEmbed(w32.snapshot(self), self, layout, w32.primaryMonitor().rect)
}
