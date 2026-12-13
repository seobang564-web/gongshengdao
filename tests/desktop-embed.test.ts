/**
 * 嵌入流程（app/main/desktop/embed.ts）和视频资源（media.ts）：用一个假的 Win32 模拟两种桌面布局，
 * 看发不发 0x052C、挂到哪个父窗口、z 序插在哪、摆的位置对不对。真 Win32 只能在 Windows 上由验证工具测。
 */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WS_CHILD, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP, type Rect, type ShellTree, type WinNode } from '@shared/desktop'
import { checkEmbed, embedWallpaper } from '../app/main/desktop/embed'
import { islandMedia, mediaUrl, serveMediaFile, timeOfDay } from '../app/main/desktop/media'
import type { Win32 } from '../app/main/desktop/win32'
import { RELAUNCH_ENV, relaunchEnv, relaunchHistory, shouldRelaunch } from '../app/main/desktop/relaunch'

const PRIMARY: Rect = { x: 0, y: 0, width: 2560, height: 1440 }
const VIRTUAL: Rect = { x: -1920, y: 0, width: 4480, height: 1440 }
const SELF = 0x99

/** 假桌面：一棵可变的窗口树，adopt / place 会真的改它 */
function fakeDesktop(kind: 'classic-unspawned' | 'raised' | 'raised-unspawned') {
  const n = (hwnd: number, cls: string, extra: Partial<WinNode> = {}): WinNode => ({ hwnd, cls, rect: VIRTUAL, style: 0, exStyle: 0, visible: true, ...extra })
  const self: WinNode = n(SELF, 'Chrome_WidgetWin_1', { rect: { x: 100, y: 100, width: 800, height: 600 }, style: 0x96000000 })
  let top: WinNode[]
  if (kind === 'raised') {
    top = [self, n(0x50, 'Progman', { exStyle: WS_EX_NOREDIRECTIONBITMAP, children: [n(0x21, 'SHELLDLL_DefView'), n(0x22, 'WorkerW')] })]
  } else if (kind === 'raised-unspawned') {
    // 24H2 资源管理器刚重启：还没有 WorkerW 子窗口
    top = [self, n(0x50, 'Progman', { exStyle: WS_EX_NOREDIRECTIONBITMAP, children: [n(0x21, 'SHELLDLL_DefView')] })]
  } else {
    top = [self, n(0x50, 'Progman', { children: [n(0x21, 'SHELLDLL_DefView')] })]
  }
  const calls: string[] = []
  const find = (h: number) => {
    for (const t of top) {
      if (t.hwnd === h) return { node: t, parent: null as WinNode | null }
      for (const c of t.children ?? []) if (c.hwnd === h) return { node: c, parent: t }
    }
    return null
  }
  const w32: Partial<Win32> = {
    snapshot: (): ShellTree => structuredClone({ top, primary: PRIMARY, virtualScreen: VIRTUAL }),
    primaryMonitor: () => ({ rect: PRIMARY, work: { ...PRIMARY, height: 1392 } }),
    findProgman: () => 0x50,
    spawnWorkerW: () => {
      calls.push('spawn')
      // 经典系统收到 0x052C：DefView 搬进一个新 WorkerW，后面再来一个壁纸层 WorkerW
      const progman = top.find((t) => t.cls === 'Progman')!
      if (kind === 'raised-unspawned') {
        progman.children!.push(n(0x22, 'WorkerW'))
        return true
      }
      const dv = progman.children!.shift()!
      top = [self, n(0x60, 'WorkerW', { children: [dv] }), n(0x70, 'WorkerW', { children: [] }), progman]
      return true
    },
    styles: (h) => ({ style: find(h)!.node.style, exStyle: find(h)!.node.exStyle }),
    adopt: (h, parent, st) => {
      calls.push(`adopt:${parent.toString(16)}`)
      const f = find(h)!
      f.node.style = st.style
      f.node.exStyle = st.exStyle
      if (f.parent) f.parent.children = f.parent.children!.filter((c) => c !== f.node)
      else top = top.filter((t) => t !== f.node)
      const p = find(parent)!.node
      p.children = [f.node, ...(p.children ?? [])]
      return 1
    },
    clientOrigin: (h) => ({ x: find(h)!.node.rect.x, y: find(h)!.node.rect.y }),
    windowRect: (h) => ({ ...find(h)!.node.rect }),
    clientRect: (h) => ({ ...find(h)!.node.rect }),
    place: (h, r, after) => {
      calls.push(`place:${after.toString(16)}`)
      const f = find(h)!
      const origin = f.parent!.rect
      f.node.rect = { x: r.x + origin.x, y: r.y + origin.y, width: r.width, height: r.height }
      if (after) {
        const kids = f.parent!.children!.filter((c) => c !== f.node)
        kids.splice(kids.findIndex((c) => c.hwnd === after) + 1, 0, f.node)
        f.parent!.children = kids
      }
      return true
    },
    isWindow: (h) => !!find(h),
  }
  return { w32: w32 as Win32, calls, get top() { return top }, find }
}

describe('嵌入流程', () => {
  it('新版布局：不发 0x052C，分层子窗口挂到 Progman，插在 DefView 下面，盖住主显示器', async () => {
    const d = fakeDesktop('raised')
    const r = await embedWallpaper(d.w32, SELF)
    expect(r.ok).toBe(true)
    expect(r.spawned).toBe(false)
    expect(r.layout.kind).toBe('raised')
    expect(d.calls).toEqual(['adopt:50', 'place:21'])
    const me = d.find(SELF)!
    expect(me.parent?.hwnd).toBe(0x50)
    expect(me.parent?.children?.map((c) => c.hwnd)).toEqual([0x21, SELF, 0x22])
    expect(me.node.rect).toEqual(PRIMARY)
    expect(me.node.style & WS_CHILD).toBe(WS_CHILD)
    expect(me.node.exStyle & WS_EX_LAYERED).toBe(WS_EX_LAYERED)
    expect(checkEmbed(d.w32, SELF, r.layout)).toEqual([])
  })

  it('新版布局 plain：不加分层', async () => {
    const d = fakeDesktop('raised')
    const r = await embedWallpaper(d.w32, SELF, 'plain')
    expect(r.ok).toBe(true)
    expect(d.find(SELF)!.node.exStyle & WS_EX_LAYERED).toBe(0)
  })

  it('24H2 资源管理器刚重启、还没有 WorkerW：先发 0x052C，再插在 DefView 下面', async () => {
    const d = fakeDesktop('raised-unspawned')
    const r = await embedWallpaper(d.w32, SELF)
    expect(r.spawned).toBe(true)
    expect(r.layout).toEqual({ kind: 'raised', progman: 0x50, defView: 0x21, workerW: 0x22 })
    expect(d.calls).toEqual(['spawn', 'adopt:50', 'place:21'])
    expect(r.ok).toBe(true)
  })

  it('经典系统还没有壁纸层：发一次 0x052C，挂到 DefView 后面那个 WorkerW，不改 z 序', async () => {
    const d = fakeDesktop('classic-unspawned')
    const r = await embedWallpaper(d.w32, SELF)
    expect(r.spawned).toBe(true)
    expect(r.layout).toEqual({ kind: 'classic', host: 0x60, wallpaper: 0x70 })
    expect(d.calls).toEqual(['spawn', 'adopt:70', 'place:0'])
    expect(r.ok).toBe(true)
    // 壁纸层从虚拟屏原点（-1920）开始：主屏在父窗口里是 x = 1920
    expect(d.find(SELF)!.node.rect).toEqual(PRIMARY)
  })

  it('被 Explorer 挤到图标上面：自检查出来', async () => {
    const d = fakeDesktop('raised')
    const r = await embedWallpaper(d.w32, SELF)
    const progman = d.find(0x50)!.node
    progman.children = [d.find(SELF)!.node, ...progman.children!.filter((c) => c.hwnd !== SELF)]
    expect(checkEmbed(d.w32, SELF, r.layout)).toEqual(['above_icons'])
  })
})

describe('视频资源', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gsd-media-'))
  writeFileSync(join(dir, 'bg_noon.mp4'), Buffer.alloc(1000, 1))
  writeFileSync(join(dir, 'A1_idle_noon.webm'), Buffer.alloc(10))
  writeFileSync(
    join(dir, 'clips_noon.json'),
    JSON.stringify({ time: 'noon', background: 'bg_noon.mp4', resolution: [2560, 1440], clips: [{ name: 'A1_idle', file: 'A1_idle_noon.webm', loop: true, x: 919, y: 647, w: 724, h: 324 }] }),
  )
  mkdirSync(join(dir, 'sub'))

  it('时段：早 6–11、午 11–18、夜其余', () => {
    expect([5, 6, 10, 11, 17, 18, 23].map(timeOfDay)).toEqual(['night', 'morning', 'morning', 'noon', 'noon', 'night', 'night'])
  })

  it('读清单：背景 + A1 待机层；这个时段没有就用别的时段；没有目录是 null', () => {
    const m = islandMedia(dir, 8)
    expect(m).toEqual({ bg: mediaUrl('bg_noon.mp4'), width: 2560, height: 1440, overlays: [{ src: mediaUrl('A1_idle_noon.webm'), x: 919, y: 647, w: 724, h: 324 }] })
    expect(islandMedia(null, 8)).toBeNull()
  })

  it('协议：只给目录里的文件、支持 Range', async () => {
    const full = serveMediaFile(dir, mediaUrl('bg_noon.mp4'), null)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-length')).toBe('1000')
    const part = serveMediaFile(dir, mediaUrl('bg_noon.mp4'), 'bytes=100-199')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect((await part.arrayBuffer()).byteLength).toBe(100)
    expect(serveMediaFile(dir, 'gsd-media://media/..%2Fetc%2Fpasswd', null).status).toBe(403)
    expect(serveMediaFile(dir, 'gsd-media://media/sub%2Fx', null).status).toBe(403)
    expect(serveMediaFile(dir, mediaUrl('nope.mp4'), null).status).toBe(404)
    expect(serveMediaFile(dir, mediaUrl('bg_noon.mp4'), 'bytes=5000-').status).toBe(416)
  })
})

describe('看门狗', () => {
  const MIN = 60_000
  it('10 分钟里最多重启 3 次，更早的不算', () => {
    const now = 100 * MIN
    expect(shouldRelaunch([], now)).toBe(true)
    expect(shouldRelaunch([now - 1 * MIN, now - 2 * MIN], now)).toBe(true)
    expect(shouldRelaunch([now - 1 * MIN, now - 2 * MIN, now - 3 * MIN], now)).toBe(false)
    expect(shouldRelaunch([now - 11 * MIN, now - 12 * MIN, now - 13 * MIN], now)).toBe(true)
  })
  it('重启的环境：去掉 ELECTRON_RUN_AS_NODE，记上这次；读回来坏的丢掉', () => {
    const now = 100 * MIN
    const env = relaunchEnv({ ELECTRON_RUN_AS_NODE: '1', GSD_USER_DATA: 'x' }, [now - 20 * MIN, now - 1 * MIN], now)
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.GSD_USER_DATA).toBe('x')
    expect(env[RELAUNCH_ENV]).toBe(`${now - MIN},${now}`)
    expect(relaunchHistory({ [RELAUNCH_ENV]: '12,abc,,-5,34' })).toEqual([12, 34])
    expect(relaunchHistory({})).toEqual([])
  })
})
