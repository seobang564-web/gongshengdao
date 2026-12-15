/**
 * 桌面窗口的纯逻辑（12 号分支）：窗口树判断、嵌入校验、坐标、暂停、鼠标转发、模式选择。
 * 窗口树是照 ADR-008 参考资料里两种布局手写的；验证工具从真机录下来的树放 tests/fixtures/desktop/，由下面最后一组读。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  coverFit,
  coveringWindow,
  desktopVisible,
  detectLayout,
  embedStyles,
  isDesktopClass,
  macOnDesktop,
  normalizeDesktopConfig,
  popupBounds,
  playState,
  PointerTracker,
  resolveMode,
  clientInset,
  pageScale,
  screenToPage,
  toParentClient,
  verifyEmbed,
  workAreaInsets,
  WS_CHILD,
  WS_EX_LAYERED,
  WS_EX_NOREDIRECTIONBITMAP,
  WS_POPUP,
  type PlayInput,
  type Rect,
  type ShellTree,
  type VisibleWindow,
  type WinNode,
} from '@shared/desktop'

const PRIMARY: Rect = { x: 0, y: 0, width: 2560, height: 1440 }
const VIRTUAL: Rect = { x: -1920, y: 0, width: 4480, height: 1440 }
const node = (hwnd: number, cls: string, extra: Partial<WinNode> = {}): WinNode => ({
  hwnd,
  cls,
  rect: VIRTUAL,
  style: 0x96000000,
  exStyle: 0,
  visible: true,
  ...extra,
})

/** Win10：0x052C 之后，DefView 在一个顶层 WorkerW 里，后面跟着壁纸层 WorkerW；还有个小的辅助 WorkerW */
function classicTree(): ShellTree {
  return {
    primary: PRIMARY,
    virtualScreen: VIRTUAL,
    top: [
      node(0x10, 'WorkerW', { rect: { x: 0, y: 0, width: 200, height: 40 } }),
      node(0x20, 'WorkerW', { children: [node(0x21, 'SHELLDLL_DefView', { children: [] })] }),
      node(0x30, 'WorkerW', { rect: { x: 0, y: 0, width: 300, height: 30 } }),
      node(0x40, 'WorkerW'),
      node(0x50, 'Progman'),
    ],
  }
}

/** Win11 24H2：DefView、WorkerW 都是 Progman 的子窗口，Progman 带 WS_EX_NOREDIRECTIONBITMAP */
function raisedTree(self?: WinNode, position: 'between' | 'top' | 'bottom' = 'between'): ShellTree {
  const dv = node(0x21, 'SHELLDLL_DefView')
  const ww = node(0x22, 'WorkerW')
  const kids = self ? (position === 'top' ? [self, dv, ww] : position === 'bottom' ? [dv, ww, self] : [dv, self, ww]) : [dv, ww]
  return {
    primary: PRIMARY,
    virtualScreen: VIRTUAL,
    top: [node(0x50, 'Progman', { exStyle: WS_EX_NOREDIRECTIONBITMAP, children: kids })],
  }
}

describe('窗口树：判断布局', () => {
  it('经典布局：DefView 所在 WorkerW 之后的下一个大 WorkerW 是壁纸层（小的辅助 WorkerW 跳过）', () => {
    expect(detectLayout(classicTree())).toEqual({ kind: 'classic', host: 0x20, wallpaper: 0x40 })
  })

  it('新版布局（24H2）：Progman 带 NOREDIRECTIONBITMAP，嵌到 Progman、插在 DefView 下面', () => {
    expect(detectLayout(raisedTree())).toEqual({ kind: 'raised', progman: 0x50, defView: 0x21, workerW: 0x22 })
  })

  it('新版布局只看到 WorkerW 子窗口（没有扩展样式）也算', () => {
    const t = raisedTree()
    t.top[0]!.exStyle = 0
    expect(detectLayout(t).kind).toBe('raised')
  })

  it('24H2 资源管理器刚重启：Progman 带 NOREDIRECTIONBITMAP 但没有 WorkerW → 先发 0x052C；发过还没有就报 no_wallpaper_layer', () => {
    const t: ShellTree = {
      primary: PRIMARY,
      virtualScreen: VIRTUAL,
      top: [node(0x50, 'Progman', { exStyle: WS_EX_NOREDIRECTIONBITMAP, children: [node(0x21, 'SHELLDLL_DefView')] })],
    }
    expect(detectLayout(t)).toEqual({ kind: 'spawn', reason: 'defview_in_progman' })
    const after = detectLayout(t, true)
    expect(after).toEqual({ kind: 'raised', progman: 0x50, defView: 0x21, workerW: null })
    const me = node(0x99, 'Chrome_WidgetWin_1', { rect: PRIMARY })
    t.top[0]!.children = [node(0x21, 'SHELLDLL_DefView'), me]
    expect(verifyEmbed(t, 0x99, after, PRIMARY)).toEqual(['no_wallpaper_layer'])
  })

  it('经典系统还没生成壁纸层：DefView 在 Progman 里 → 要发 0x052C；发过还这样就放弃', () => {
    const t: ShellTree = { primary: PRIMARY, virtualScreen: VIRTUAL, top: [node(0x50, 'Progman', { children: [node(0x21, 'SHELLDLL_DefView')] })] }
    expect(detectLayout(t)).toEqual({ kind: 'spawn', reason: 'defview_in_progman' })
    expect(detectLayout(t, true).kind).toBe('none')
  })

  it('经典布局缺壁纸层 WorkerW：没发过就发，发过就放弃', () => {
    const t = classicTree()
    t.top.splice(3, 1)
    expect(detectLayout(t).kind).toBe('spawn')
    expect(detectLayout(t, true)).toEqual({ kind: 'none', reason: 'no_wallpaper_workerw' })
  })

  it('没有 Progman / DefView（资源管理器没在跑）', () => {
    expect(detectLayout({ primary: PRIMARY, virtualScreen: VIRTUAL, top: [] })).toEqual({ kind: 'none', reason: 'no_progman' })
    expect(detectLayout({ primary: PRIMARY, virtualScreen: VIRTUAL, top: [node(0x50, 'Progman')] })).toEqual({ kind: 'none', reason: 'no_defview' })
  })
})

describe('窗口树：嵌入样式与校验', () => {
  it('嵌入样式：去掉弹出窗口位、加子窗口位；新版布局加分层', () => {
    const s = embedStyles(0x96cf0000, 0x40100, true)
    expect(s.style & WS_CHILD).toBe(WS_CHILD)
    expect((s.style & WS_POPUP) >>> 0).toBe(0)
    expect(s.exStyle & WS_EX_LAYERED).toBe(WS_EX_LAYERED)
    expect(embedStyles(0x96cf0000, 0, false).exStyle & WS_EX_LAYERED).toBe(0)
  })

  const target: Rect = { x: 1920, y: 0, width: 2560, height: 1440 }
  const self = (extra: Partial<WinNode> = {}) => node(0x99, 'Chrome_WidgetWin_1', { rect: target, ...extra })

  it('新版布局：插在 DefView 和 WorkerW 之间、可见、位置对 → 没问题', () => {
    const t = raisedTree(self())
    expect(verifyEmbed(t, 0x99, detectLayout(t), target)).toEqual([])
  })

  it('新版布局：跑到图标上面 / 系统 WorkerW 下面都查得出来', () => {
    const top = raisedTree(self(), 'top')
    expect(verifyEmbed(top, 0x99, detectLayout(top), target)).toEqual(['above_icons'])
    const bottom = raisedTree(self(), 'bottom')
    expect(verifyEmbed(bottom, 0x99, detectLayout(bottom), target)).toEqual(['below_workerw'])
  })

  it('经典布局：在壁纸层 WorkerW 里才对；被挤回顶层、隐藏、位置不对都报出来', () => {
    const t = classicTree()
    const layout = detectLayout(t)
    t.top[3]!.children = [self()]
    expect(verifyEmbed(t, 0x99, layout, target)).toEqual([])
    t.top[3]!.children = [self({ visible: false, rect: { ...target, width: 100 } })]
    expect(verifyEmbed(t, 0x99, layout, target)).toEqual(['hidden', 'wrong_rect'])
    t.top[3]!.children = []
    t.top.unshift(self())
    expect(verifyEmbed(t, 0x99, layout, target)).toEqual(['wrong_parent'])
    t.top.shift()
    expect(verifyEmbed(t, 0x99, layout, target)).toEqual(['missing'])
  })
})

describe('坐标', () => {
  it('副屏在主屏左边：壁纸层从虚拟屏原点开始，主屏在父窗口里的位置是正的', () => {
    expect(toParentClient({ x: 0, y: 0, width: 2560, height: 1440 }, { x: -1920, y: 0 })).toEqual({ x: 1920, y: 0, width: 2560, height: 1440 })
  })

  it('屏幕物理像素 → 页面 CSS px（150% 缩放）', () => {
    expect(screenToPage({ x: 1500, y: 300 }, { x: 0, y: 0, width: 3840, height: 2160 }, 1.5)).toEqual({ x: 1000, y: 200 })
  })

  // 12-13 Windows 11 实测（1920×1080）：窗口 0–1920，页面（客户区）7–1913；勾选框 28×28
  const inside = (p: { x: number; y: number }, box: Rect) => p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height
  it('100%：按客户区换算，点在勾选框右缘里面也算点中（按整个窗口换算会偏 7 px，点不中）', () => {
    const box = { x: 1541, y: 188.9, width: 28, height: 28 }
    const client = { x: 7, y: 0, width: 1906, height: 1073 }
    const edge = { x: 1571, y: 203 }
    expect(inside(screenToPage(edge, client, pageScale(1, 96)), box)).toBe(true)
    expect(inside(screenToPage(edge, { x: 0, y: 0, width: 1920, height: 1080 }, 1), box)).toBe(false)
  })

  it('125%：嵌进去以后窗口 DPI 报 96，要用显示器缩放 1.25 换算才点得中', () => {
    const box = { x: 1158.8, y: 188.6, width: 28, height: 28 }
    // 125% 时客户区左边没量，按 7 px 边框 × 1.25 ≈ 9 估（反推点击结果是 8–9）
    const client = { x: 9, y: 0, width: 1905, height: 1072 }
    const center = { x: 1474, y: 253 }
    expect(pageScale(1.25, 96)).toBe(1.25)
    expect(inside(screenToPage(center, client, pageScale(1.25, 96)), box)).toBe(true)
    // 原来的算法：整个窗口 + 窗口 DPI（96）→ 落在 (1474, 253)，离勾选框 300 px
    expect(inside(screenToPage(center, { x: 0, y: 0, width: 1920, height: 1080 }, 96 / 96), box)).toBe(false)
  })

  it('拿不到显示器缩放时退回窗口 DPI', () => {
    expect(pageScale(undefined, 144)).toBe(1.5)
    expect(pageScale(0, 0)).toBe(1)
  })

  it('客户区比窗口小多少：实测的 7 px 边框', () => {
    expect(clientInset({ x: 0, y: 0, width: 1920, height: 1080 }, { x: 7, y: 0, width: 1906, height: 1073 })).toEqual({ left: 7, top: 0, right: 7, bottom: 7 })
    expect(clientInset({ x: 0, y: 0, width: 1920, height: 1080 }, { x: 0, y: 0, width: 1920, height: 1080 })).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
  })

  it('cover 裁切：16:10 屏幕上 16:9 视频左右被裁', () => {
    const f = coverFit({ width: 1920, height: 1200 }, { width: 2560, height: 1440 })
    expect(f.height).toBe(1200)
    expect(f.width).toBeCloseTo(2133.33, 1)
    expect(f.x).toBeCloseTo(-106.67, 1)
    expect(f.y).toBe(0)
  })

  it('工作区：任务栏在下面 48 px', () => {
    expect(workAreaInsets({ x: 0, y: 0, width: 1920, height: 1080 }, { x: 0, y: 0, width: 1920, height: 1032 })).toEqual({ top: 0, right: 0, bottom: 48, left: 0 })
  })
})

describe('暂停与省电', () => {
  const work: Rect = { x: 0, y: 0, width: 1920, height: 1032 }
  const win = (extra: Partial<VisibleWindow>): VisibleWindow => ({ cls: 'Notepad', rect: work, minimized: false, cloaked: false, own: false, ...extra })

  it('最大化窗口（超出显示器 8 px）、全屏窗口算挡住', () => {
    expect(coveringWindow([win({ rect: { x: -8, y: -8, width: 1936, height: 1048 } })], work)?.cls).toBe('Notepad')
    expect(coveringWindow([win({ rect: { x: 0, y: 0, width: 1920, height: 1080 } })], work)).not.toBeNull()
  })

  it('普通大小、最小化、别的虚拟桌面（cloaked）、任务栏、自己的窗口不算', () => {
    const list = [
      win({ rect: { x: 100, y: 100, width: 1200, height: 800 } }),
      win({ minimized: true }),
      win({ cloaked: true }),
      win({ cls: 'Shell_TrayWnd' }),
      win({ cls: 'WorkerW' }),
      win({ own: true }),
    ]
    expect(coveringWindow(list, work)).toBeNull()
  })

  const base: PlayInput = { userPaused: false, locked: false, suspended: false, onBattery: false, covered: false, fullscreenApp: false }
  it('优先级：睡眠 > 锁屏 > 手动 > 挡住 > 全屏 > 电池（静态）', () => {
    expect(playState(base)).toEqual({ state: 'play', reason: null })
    expect(playState({ ...base, onBattery: true })).toEqual({ state: 'static', reason: 'battery' })
    expect(playState({ ...base, onBattery: true, covered: true })).toEqual({ state: 'pause', reason: 'covered' })
    expect(playState({ ...base, fullscreenApp: true })).toEqual({ state: 'pause', reason: 'fullscreen' })
    expect(playState({ ...base, userPaused: true, covered: true })).toEqual({ state: 'pause', reason: 'user' })
    expect(playState({ ...base, locked: true, userPaused: true })).toEqual({ state: 'pause', reason: 'locked' })
    expect(playState({ ...base, suspended: true, locked: true })).toEqual({ state: 'pause', reason: 'suspended' })
  })

  it('桌面露着：手动暂停、电池时还算露着；挡住、全屏、锁屏不算', () => {
    expect(desktopVisible({ ...base, userPaused: true, onBattery: true })).toBe(true)
    expect(desktopVisible({ ...base, covered: true })).toBe(false)
    expect(desktopVisible({ ...base, fullscreenApp: true })).toBe(false)
    expect(desktopVisible({ ...base, locked: true })).toBe(false)
  })
})

describe('鼠标转发', () => {
  it('Windows：图标列表、壁纸层算桌面，别的窗口不算', () => {
    expect(isDesktopClass('SysListView32')).toBe(true)
    expect(isDesktopClass('WorkerW')).toBe(true)
    expect(isDesktopClass('Chrome_WidgetWin_1')).toBe(false)
    expect(isDesktopClass('#32768')).toBe(false) // 右键菜单
  })

  it('Mac：普通窗口、菜单栏挡着不算桌面；透明窗口、自己的窗口、桌面层级不算挡', () => {
    const r = { x: 0, y: 0, width: 500, height: 500 }
    expect(macOnDesktop([{ layer: 0, rect: r, pid: 2, alpha: 1 }], { x: 10, y: 10 }, 1)).toBe(false)
    expect(macOnDesktop([{ layer: 0, rect: r, pid: 2, alpha: 1 }], { x: 600, y: 10 }, 1)).toBe(true)
    expect(macOnDesktop([{ layer: 0, rect: r, pid: 2, alpha: 0 }], { x: 10, y: 10 }, 1)).toBe(true)
    expect(macOnDesktop([{ layer: 0, rect: r, pid: 1, alpha: 1 }], { x: 10, y: 10 }, 1)).toBe(true)
    expect(macOnDesktop([{ layer: -2147483603, rect: r, pid: 3, alpha: 1 }], { x: 10, y: 10 }, 1)).toBe(true)
    // 程序坞盖满全屏的那个窗口（本机实测：层级 20、alpha 1）
    expect(macOnDesktop([{ layer: 20, rect: r, pid: 550, alpha: 1 }], { x: 10, y: 10 }, 1)).toBe(true)
  })

  it('移动、停住不重复发、离开补 leave', () => {
    const t = new PointerTracker()
    expect(t.sample({ page: { x: 1, y: 2 }, onDesktop: true })).toEqual([{ type: 'move', x: 1, y: 2 }])
    expect(t.sample({ page: { x: 1, y: 2 }, onDesktop: true })).toEqual([])
    expect(t.active).toBe(true)
    expect(t.sample({ page: { x: 1, y: 2 }, onDesktop: false })).toEqual([{ type: 'leave' }])
    expect(t.sample({ page: null, onDesktop: false })).toEqual([])
  })

  it('在桌面上点一下：down + up；被别的窗口挡着时按下不转发', () => {
    const t = new PointerTracker()
    const on = { page: { x: 5, y: 5 }, onDesktop: true }
    expect(t.button(true, on)).toEqual([{ type: 'move', x: 5, y: 5 }, { type: 'down', x: 5, y: 5 }])
    expect(t.button(false, on)).toEqual([{ type: 'up', x: 5, y: 5 }])
    const off = { page: { x: 5, y: 5 }, onDesktop: false }
    expect(t.button(true, off)).toEqual([{ type: 'leave' }])
    expect(t.button(false, off)).toEqual([])
  })

  it('按着拖出桌面：先补 up 再 leave，页面不会卡在按下', () => {
    const t = new PointerTracker()
    t.button(true, { page: { x: 5, y: 5 }, onDesktop: true })
    expect(t.reset()).toEqual([{ type: 'up', x: 5, y: 5 }, { type: 'leave' }])
  })
})

describe('窗口模式', () => {
  const cfg = normalizeDesktopConfig(undefined)
  it('设置读不出来用默认', () => {
    expect(cfg).toEqual({ mode: 'auto', paused: false, fakeBattery: false, corner: 'tr', collapsed: false })
    expect(normalizeDesktopConfig({ mode: 'x', paused: 1 })).toEqual(cfg)
  })
  it('14 号：卡片的角只认四个，收起只认 true', () => {
    expect(normalizeDesktopConfig({ corner: 'bl', collapsed: true })).toMatchObject({ corner: 'bl', collapsed: true })
    expect(normalizeDesktopConfig({ corner: 'middle', collapsed: 'yes' })).toMatchObject({ corner: 'tr', collapsed: false })
  })
  it('auto：打包版贴桌面，开发版普通窗口；环境变量优先，只认这个系统支持的', () => {
    expect(resolveMode({ platform: 'win32', packaged: true, config: cfg })).toBe('wallpaper')
    expect(resolveMode({ platform: 'darwin', packaged: true, config: cfg })).toBe('mac-desktop')
    expect(resolveMode({ platform: 'win32', packaged: false, config: cfg })).toBe('window')
    expect(resolveMode({ platform: 'darwin', packaged: false, env: 'mac-desktop', config: cfg })).toBe('mac-desktop')
    expect(resolveMode({ platform: 'darwin', packaged: false, env: 'wallpaper', config: cfg })).toBe('window')
    expect(resolveMode({ platform: 'win32', packaged: true, env: 'window', config: cfg })).toBe('window')
    expect(resolveMode({ platform: 'linux', packaged: true, config: cfg })).toBe('window')
    expect(resolveMode({ platform: 'win32', packaged: true, config: { ...cfg, mode: 'window' } })).toBe('window')
    expect(resolveMode({ platform: 'win32', packaged: false, config: { ...cfg, mode: 'desktop' } })).toBe('wallpaper')
  })
})

// 验证工具在真机上录的窗口树（12 号阶段 1 之后才有）：每棵都要判断出能嵌入的布局
const FIXTURES = join(import.meta.dirname, 'fixtures', 'desktop')
const recorded = existsSync(FIXTURES) ? readdirSync(FIXTURES).filter((f) => f.endsWith('.tree.json')) : []
describe.runIf(recorded.length > 0)('真机录下的窗口树', () => {
  for (const f of recorded) {
    it(f, () => {
      const rec = JSON.parse(readFileSync(join(FIXTURES, f), 'utf8')) as {
        tree: ShellTree
        expect: string
        /** 有嵌入后的树时：用嵌入前判断出的布局校验嵌入后的树 */
        self?: number
        target?: Rect
        after?: ShellTree
        afterProblems?: string[]
      }
      const layout = detectLayout(rec.tree)
      expect(layout.kind).toBe(rec.expect)
      if (rec.after && rec.self && rec.target) {
        // 要发 0x052C 的：用发过以后的树（spawned = true）重新判断，再校验
        const used = layout.kind === 'spawn' ? detectLayout(rec.after, true) : layout
        expect(verifyEmbed(rec.after, rec.self, used, rec.target)).toEqual(rec.afterProblems ?? [])
      }
    })
  }
})

describe('浮层位置（14 号）', () => {
  const work = { x: 0, y: 25, width: 1440, height: 875 }
  const origin = { x: 0, y: 0 }
  it('卡片在右上：浮层放在卡片左边，顶对齐', () => {
    const b = popupBounds({ x: 1056, y: 49, width: 360, height: 240, side: 'left' }, { width: 400, height: 260 }, origin, work)
    expect(b).toEqual({ x: 1056 - 400 - 12, y: 49, width: 400, height: 260 })
  })
  it('人物头顶：居中放在上面；太靠边、太靠上就夹进工作区', () => {
    expect(popupBounds({ x: 700, y: 400, width: 80, height: 8, side: 'above' }, { width: 460, height: 120 }, origin, work)).toEqual({ x: 510, y: 268, width: 460, height: 120 })
    expect(popupBounds({ x: 10, y: 30, width: 80, height: 8, side: 'above' }, { width: 460, height: 120 }, origin, work)).toEqual({ x: 8, y: 33, width: 460, height: 120 })
  })
  it('主显示器不在原点：加上显示器左上角', () => {
    const b = popupBounds({ x: 100, y: 100, width: 300, height: 200, side: 'right' }, { width: 400, height: 260 }, { x: -1920, y: 0 }, { x: -1920, y: 0, width: 1920, height: 1040 })
    expect(b).toEqual({ x: -1920 + 100 + 300 + 12, y: 100, width: 400, height: 260 })
  })
})
