/**
 * 播放器主进程这头（13 号分支）：视频资源库（找目录、读清单、缺文件、协议）和 PlayerService
 * （冷启动、按 started 推进、事件来了重新推下一段、窗口重建后接着播、调试切场景、时段变化）。
 * 不开 Electron：假时钟、假随机数、假的「发给页面」。
 */
import { mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { manifestFiles, parseManifest, type Manifests, type PlayerCommand, type SceneId, type Segment } from '@shared/player'
import { dirCandidates, MediaLibrary, mediaUrl, serveMediaFile } from '../app/main/player/media'
import { PlayerService } from '../app/main/player/service'
import type { Logger } from '../app/main/log/logger'

const FIX = join(import.meta.dirname, 'fixtures', 'player')
const SRC: Record<SceneId, string[]> = { island: ['clips_morning.json', 'clips_noon.json', 'clips_night.json'], classroom: ['clips_classroom.json'], cabin: ['clips_cabin.json'] }
const silent: Logger = { info: () => {}, warn: () => {}, error: () => {}, currentFile: () => '' }

/** 在临时目录里搭一套假的成品目录：清单照抄，视频是占位文件 */
function fakeMediaRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'gsd-player-'))
  for (const scene of ['island', 'classroom', 'cabin'] as const) {
    const dir = join(root, scene)
    mkdirSync(dir)
    for (const f of SRC[scene]) {
      const text = readFileSync(join(FIX, f), 'utf8')
      writeFileSync(join(dir, f), text)
      const r = parseManifest(JSON.parse(text), scene)
      if (r.ok) for (const x of manifestFiles(r.manifest)) writeFileSync(join(dir, x), Buffer.alloc(1000, 1))
    }
  }
  return root
}

describe('视频资源库', () => {
  const root = fakeMediaRoot()
  const none = { island: null, classroom: null, cabin: null }

  it('目录的优先级：设置 > GSD_MEDIA_DIR 子目录 > 默认', () => {
    const c = dirCandidates('island', { platform: 'win32', home: 'C:\\Users\\u', env: 'E:\\v', config: { ...none, island: 'F:\\i' } })
    expect(c.map((x) => x.source)).toEqual(['setting', 'env', 'env', 'default'])
    expect(c.at(-1)!.dir).toBe('D:\\gsd_island\\output\\video')
    expect(dirCandidates('cabin', { platform: 'win32', home: '', config: none })[0]!.dir).toBe('D:\\gsd_cabin\\output\\video')
    expect(dirCandidates('classroom', { platform: 'darwin', home: '/Users/u', config: none })[0]!.dir).toBe(join('/Users/u', 'Desktop', '共生岛', '视频', 'classroom'))
  })

  it('三个场景都读到；缺人物层文件的片段去掉，缺背景的清单不用', () => {
    const lib = new MediaLibrary({ platform: 'linux', home: '/nonexistent', env: root, config: () => none })
    expect(lib.statusList().map((s) => [s.scene, s.ok, s.source, s.variants])).toEqual([
      ['island', true, 'env', ['morning', 'noon', 'night']],
      ['classroom', true, 'env', ['classroom']],
      ['cabin', true, 'env', ['cabin']],
    ])
    unlinkSync(join(root, 'island', 'C2b_feed_noon.webm'))
    unlinkSync(join(root, 'island', 'bg_morning.mp4'))
    lib.reload()
    const st = lib.statusList()[0]!
    expect(st.variants).toEqual(['noon', 'night'])
    expect(st.missing).toEqual(['C2b_feed_noon.webm', 'bg_morning.mp4'].sort())
    expect(lib.manifests.noon!.clips.C2b_feed).toBeUndefined()
    expect(lib.manifests.noon!.clips.A1_idle).toBeDefined()
    expect(lib.has('island')).toBe(true)
  })

  it('设置里选的目录没有清单：报出来', () => {
    const lib = new MediaLibrary({ platform: 'linux', home: '/nonexistent', config: () => ({ ...none, cabin: root }) })
    const cabin = lib.statusList()[2]!
    expect(cabin).toMatchObject({ ok: false, source: 'setting' })
    expect(cabin.problems[0]).toContain('没有这个场景的清单')
  })

  it('协议：按场景找目录、只给目录里的文件、支持 Range', async () => {
    const lib = new MediaLibrary({ platform: 'linux', home: '/nonexistent', env: root, config: () => none })
    const full = lib.serve(mediaUrl('cabin', 'D2_sleep.webm'), null)
    expect(full.status).toBe(200)
    const part = lib.serve(mediaUrl('island', 'bg_noon.mp4'), 'bytes=100-199')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000')
    expect((await part.arrayBuffer()).byteLength).toBe(100)
    expect(lib.serve('gsd-media://island/..%2Fclassroom%2Fbg_classroom.mp4', null).status).toBe(403)
    expect(lib.serve('gsd-media://island/..%5Cx', null).status).toBe(403)
    expect(lib.serve(mediaUrl('island', 'bg_classroom.mp4'), null).status).toBe(404)
    expect(lib.serve('gsd-media://elsewhere/bg_noon.mp4', null).status).toBe(404)
    expect(serveMediaFile(join(root, 'island'), mediaUrl('island', 'bg_noon.mp4'), 'bytes=5000-').status).toBe(416)
  })
})

// —— PlayerService ——

function loadAll(): Manifests {
  const m: Manifests = {}
  for (const scene of ['island', 'classroom', 'cabin'] as const)
    for (const f of SRC[scene]) {
      const r = parseManifest(JSON.parse(readFileSync(join(FIX, f), 'utf8')), scene)
      if (r.ok) m[r.manifest.variant] = r.manifest
    }
  return m
}

function setup(o: { hour?: number } = {}) {
  const manifests = loadAll()
  const sent: PlayerCommand[] = []
  let now = new Date(2026, 11, 13, o.hour ?? 9, 0, 0).getTime()
  let r = 0.42
  const player = new PlayerService({
    log: silent,
    library: { manifests, has: () => true },
    urlOf: (scene, f) => `gsd-media://${scene}/${f}`,
    send: (c) => sent.push(c),
    dayStartMin: () => 7 * 60,
    now: () => now,
    rng: () => (r = (r * 9301 + 49297) % 233280 / 233280),
  })
  const advance = (ms: number) => (now += ms)
  const lastNext = (layer = 'elaina'): Segment | undefined => [...sent].reverse().find((c): c is Extract<PlayerCommand, { kind: 'next' }> => c.kind === 'next' && c.segment.layer === layer)?.segment
  /** 页面开始播某一段 */
  const start = (seg: Segment, bgFrame = 0) => player.started({ layer: seg.layer, seq: seg.seq, bgFrame, prev: null })
  return { player, sent, advance, lastNext, start, getNow: () => now }
}

describe('PlayerService', () => {
  it('冷启动：早上 9 点 → A1 早上版、淡入、背景重新开始；页面报 started 后推下一段', () => {
    const t = setup({ hour: 9 })
    const [cmd] = t.player.hello()
    expect(cmd).toMatchObject({ kind: 'reset', reason: 'start', bgFrame: 0 })
    const seg = (cmd as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    expect(seg).toMatchObject({ clip: 'A1_idle', variant: 'morning', fadeIn: 12, src: 'gsd-media://island/A1_idle_morning.webm', bg: { mode: 'restart', src: 'gsd-media://island/bg_morning.mp4' } })
    expect(t.sent).toHaveLength(0)
    t.start(seg)
    expect(t.lastNext()).toMatchObject({ clip: 'A1_idle', variant: 'morning', fadeIn: 0 })
  })

  it('晚上 20 点冷启动：直接坐在篝火旁', () => {
    const t = setup({ hour: 20 })
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    expect(seg).toMatchObject({ clip: 'C3_fire_loop', variant: 'night', fadeIn: 12 })
  })

  it('事件来了：马上重新推下一段（afterSeq 还是当前这段）；同样的决定不重复推', () => {
    const t = setup()
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    t.start(seg)
    const n = t.sent.length
    t.player.onEvent({ type: 'task_done', taskId: 1, title: '不会进播放器', source: 'card', at: 0 })
    const next = t.lastNext()!
    expect(t.sent.length).toBe(n + 1)
    expect(next.clip).toBe('B3_cheer')
    expect((t.sent.at(-1) as Extract<PlayerCommand, { kind: 'next' }>).afterSeq).toBe(seg.seq)
    t.player.tick()
    expect(t.sent.length).toBe(n + 1)
    // 页面换到 B3：状态机推进，事件从队列里拿掉，下一段回到待机
    t.start(next)
    expect(t.player.status().island!.events).toEqual([])
    expect(t.lastNext()!.clip).toBe('A1_idle')
  })

  it('页面报的 seq 不认识 / 比当前旧：不动', () => {
    const t = setup()
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    t.start(seg)
    const before = t.player.status().layers[0]!.seq
    t.player.started({ layer: 'elaina', seq: 9999, bgFrame: 0, prev: null })
    t.player.started({ layer: 'elaina', seq: seg.seq, bgFrame: 0, prev: null })
    expect(t.player.status().layers[0]!.seq).toBe(before)
  })

  it('窗口重建：按最近一次进度 + 过去的时间接着播；这段已经播完就从下一段开始', () => {
    const t = setup()
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    t.start(seg)
    t.player.progress({ bg: { file: 'bg_morning.mp4', frame: 50 }, layers: [{ layer: 'elaina', seq: seg.seq, frame: 100 }], stalls: 0, maxStallMs: 0, bgLoops: [], rate: 1 })
    t.advance(1000)
    const cmds = t.player.hello()
    expect(cmds[0]).toMatchObject({ kind: 'reset', reason: 'resume', bgFrame: 74 })
    expect((cmds[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]).toMatchObject({ seq: seg.seq, startFrame: 124 })
    expect(cmds[1]).toMatchObject({ kind: 'next', afterSeq: seg.seq })
    // 暂停期间不往前估
    t.player.setPlaying(false)
    t.advance(60_000)
    expect((t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!.startFrame).toBe(100)
    // 播着过了 10 秒：A1 已经播完，从下一段第 1 帧开始
    t.player.setPlaying(true)
    t.advance(10_000)
    const r = t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>
    expect(r.segments[0]).toMatchObject({ clip: 'A1_idle', startFrame: 0 })
    expect(r.segments[0]!.seq).toBeGreaterThan(seg.seq)
  })

  it('换时段：调试面板强制中午 → 下一段 A1 中午版，和早上版交叉淡化', () => {
    const t = setup()
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    t.start(seg)
    t.player.debug({ kind: 'time', time: 'noon' })
    expect(t.lastNext()).toMatchObject({ clip: 'A1_idle', variant: 'noon', cross: { src: 'gsd-media://island/A1_idle_morning.webm', frames: 24 }, bg: { file: 'bg_noon.mp4', fade: 24 } })
  })

  it('系统时间走到 11 点：tick 发现时段变了，重新推', () => {
    const t = setup({ hour: 10 })
    const seg = (t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!
    t.start(seg)
    t.advance(60 * 60_000)
    t.player.tick()
    expect(t.lastNext()).toMatchObject({ variant: 'noon', cross: { frames: 24 } })
  })

  it('调试切场景：教室两层一起开始，带 12 帧淡化；木屋学习时完成 → B6', () => {
    const t = setup()
    t.start((t.player.hello()[0] as Extract<PlayerCommand, { kind: 'reset' }>).segments[0]!)
    t.player.debug({ kind: 'scene', scene: 'classroom' })
    const r = t.sent.at(-1) as Extract<PlayerCommand, { kind: 'reset' }>
    expect(r).toMatchObject({ kind: 'reset', reason: 'scene', fade: 12 })
    expect(r.segments.map((s) => [s.layer, s.clip])).toEqual([
      ['elaina', 'B5_listen'],
      ['teacher', 'T1_lecture'],
    ])
    for (const s of r.segments) t.start(s)
    expect(t.lastNext('teacher')!.clip).toBe('T1_lecture')
    expect(t.lastNext('elaina')!.clip).toBe('B5_listen')
    // 教室里来了完成：人物不动，只给桌面一条小提示（14 号）
    const n = t.sent.length
    t.player.onEvent({ type: 'task_done', taskId: 1, title: '报告', source: 'card', at: 0 })
    expect(t.sent.slice(n)).toEqual([{ kind: 'notice', event: 'task_done', title: '报告' }])

    t.player.debug({ kind: 'scene', scene: 'cabin', entry: 'study' })
    const c = t.sent.at(-1) as Extract<PlayerCommand, { kind: 'reset' }>
    expect(c.segments.map((s) => [s.clip, s.cam, s.fadeIn])).toEqual([['B1_study', 'E_monitor', 12]])
    t.start(c.segments[0]!)
    t.player.onEvent({ type: 'task_done', taskId: 2, title: '', source: 'chat', at: 0 })
    expect(t.lastNext()).toMatchObject({ clip: 'B6_smile', cam: 'E_monitor' })
  })

  it('首页：当前时段的背景 + A1', () => {
    const t = setup({ hour: 14 })
    expect(t.player.home()).toEqual({
      time: 'noon',
      bg: 'gsd-media://island/bg_noon.mp4',
      width: 2560,
      height: 1440,
      overlay: { src: 'gsd-media://island/A1_idle_noon.webm', x: 919, y: 647, w: 724, h: 324 },
    })
  })
})

describe('自动验收的性能汇总', () => {
  it('只算验收开始以后、在播放的那些秒', async () => {
    const { perfSummary } = await import('../app/main/player/acceptance')
    const p = (t: number, state: string, bgFps: number, dropped: number) => ({ t, state, bgFps, overlayFps: bgFps - 1, dropped, cpu: 2, gpuCpu: 1 })
    const s = perfSummary([p(0, 'play', 10, 0), p(1000, 'play', 24, 5), p(2000, 'pause', 0, 5), p(3000, 'play', 23, 6), p(4000, 'play', 19, 9)], 500)
    expect(s.seconds).toBe(3)
    expect(s.bgFps).toEqual({ median: 23, p5: 19, min: 19, under20: 1 })
    expect(s.droppedTotal).toBe(4)
  })
})
