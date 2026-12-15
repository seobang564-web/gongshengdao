/**
 * 播放器的纯逻辑（13 号分支）：清单解析、片段图找路、岛屿状态机（SPEC-DS-9 的每条规则、时段切换 SPEC-DS-2 的时机）、
 * 教室、木屋、帧的换算，以及 1 万步随机长跑的不变量。
 * 清单夹具是 Windows 上渲染出来的三份成品清单（tests/fixtures/player/，只有片段名和数字）。
 * 设了 GSD_EVIDENCE_DIR 时把场景结果和长跑统计写成 fsm_scenarios.json、soak.json（npm run evidence:player）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  cabinCam,
  cabinTaskDone,
  cabinWant,
  crossOpacity,
  decideCabin,
  decideClassroom,
  decideIsland,
  DEFAULT_POLICY,
  endNode,
  enterCabin,
  enterClassroom,
  enterIsland,
  estimateFrame,
  expireEvents,
  fadeOpacity,
  forceInsert,
  frameOf,
  initialCabin,
  initialClassroom,
  initialIsland,
  islandTimeAt,
  manifestFiles,
  parseManifest,
  pushEvent,
  route,
  seekTime,
  startedCabin,
  startedClassroom,
  startedIsland,
  startNode,
  toSegment,
  type Decision,
  type IslandPolicy,
  type IslandState,
  type IslandTime,
  type Manifests,
  type PlayerEventKind,
  type SceneId,
  type SceneManifest,
} from '@shared/player'

const FIX = join(import.meta.dirname, 'fixtures', 'player')
function load(file: string, scene: SceneId): SceneManifest {
  const r = parseManifest(JSON.parse(readFileSync(join(FIX, file), 'utf8')), scene)
  if (!r.ok) throw new Error(r.problems.join('; '))
  return r.manifest
}
const ISLAND: Manifests = { morning: load('clips_morning.json', 'island'), noon: load('clips_noon.json', 'island'), night: load('clips_night.json', 'island') }
const ALL: Manifests = { ...ISLAND, classroom: load('clips_classroom.json', 'classroom'), cabin: load('clips_cabin.json', 'cabin') }

/** 可重复的随机数（mulberry32） */
function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const evidence: Record<string, unknown> = {}

// —— 岛屿模拟器 ——

interface SimStep {
  d: Decision
  state: IslandState
  now: number
}
interface SimOpts {
  time: IslandTime
  steps: number
  seed?: number
  /** 第 k 步决定之前来的事件 */
  events?: Record<number, PlayerEventKind>
  /** 第 k 步起的目标时段 */
  targets?: Record<number, IslandTime>
  policy?: IslandPolicy
  setup?: (s: IslandState) => IslandState
  /** 每步之间额外过去的毫秒数（模拟暂停） */
  idleMs?: number
}
function simulate(o: SimOpts): SimStep[] {
  const rng = seeded(o.seed ?? 1)
  let s = initialIsland(o.time, ISLAND, rng, o.policy)
  if (o.setup) s = o.setup(s)
  let now = 1_000_000
  let target = o.time
  const out: SimStep[] = []
  let id = 1
  for (let k = 0; k < o.steps; k++) {
    if (o.targets?.[k]) target = o.targets[k]!
    if (o.events?.[k]) s = pushEvent(s, { id: id++, kind: o.events[k]!, at: now })
    s = expireEvents(s, now).state
    const ctx = { manifests: ISLAND, target, now, policy: o.policy }
    const d = k === 0 && s.clip === null && s.node !== 'door' ? enterIsland(s, ctx) : decideIsland(s, ctx)
    s = startedIsland(s, d, { ...ctx, rng })
    const frames = d.clip ? ISLAND[d.variant]!.clips[d.clip]!.frames : 192
    now += (frames / 24) * 1000 + (o.idleMs ?? 0)
    out.push({ d, state: s, now })
  }
  return out
}
const names = (steps: SimStep[]) => steps.map((x) => x.d.clip ?? '(空场)')

describe('清单', () => {
  it('三个时段的岛屿清单：片段数、位置、单机位', () => {
    expect(Object.keys(ISLAND.morning!.clips)).toHaveLength(8)
    expect(Object.keys(ISLAND.noon!.clips)).toHaveLength(9)
    expect(Object.keys(ISLAND.night!.clips)).toHaveLength(9)
    const a1 = ISLAND.morning!.clips.A1_idle!
    expect(a1).toMatchObject({ frames: 192, loop: true, from: 'stand', poseFrom: 'stand', cams: ['main'] })
    expect(a1.views.main).toEqual({ file: 'A1_idle_morning.webm', background: 'bg_morning.mp4', x: 582, y: 517, w: 1060, h: 630 })
    // 午 / 夜的 A1 裁剪框不一样：换时段时两层各贴各的
    expect(ISLAND.noon!.clips.A1_idle!.views.main!.x).toBe(919)
    // B4 结尾 12 帧已经做进视频
    expect(ISLAND.night!.clips.B4_rush).toMatchObject({ fadeOut: 12, fadeMode: 'baked', to: 'door' })
  })
  it('教室两层、木屋机位与 fade_mode', () => {
    const c = ALL.classroom!
    expect(c.layers).toEqual(['elaina', 'teacher'])
    expect(c.clips.T1_lecture).toMatchObject({ layer: 'teacher', frames: 576, loop: true })
    expect(c.clips.T2_pace).toMatchObject({ layer: 'teacher', frames: 441, loop: false })
    const k = ALL.cabin!
    expect(k.background).toBeNull()
    expect(k.clips.B1_study!.cams).toEqual(['E_monitor', 'A_right34'])
    expect(k.clips.B6_smile).toMatchObject({ next: 'B1_study', trigger: 'task_done' })
    expect(k.clips.D2_sleep).toMatchObject({ fadeIn: 12, fadeOut: 12, fadeMode: 'player' })
    expect(k.clips.W_door_desk).toMatchObject({ fadeIn: 12, fadeMode: 'baked' })
    expect(k.flow).toEqual(['W_door_desk', 'A4_sit', 'B1_study', 'A4_up', 'W_desk_bed', 'D2_sleep', 'W_bed_window', 'G6_curtain', 'W_window_hat', 'G5_hat', 'W_hat_door'])
  })
  it('引用的文件和 Mac 上的成品目录对得上（数量）', () => {
    const island = new Set(['morning', 'noon', 'night'].flatMap((t) => manifestFiles(ISLAND[t]!)))
    expect(island.size).toBe(3 + 26)
    expect(manifestFiles(ALL.classroom!)).toHaveLength(4)
    expect(manifestFiles(ALL.cabin!)).toHaveLength(14 + 8)
  })
  it('坏清单：报问题，不抛错', () => {
    expect(parseManifest(null, 'island').ok).toBe(false)
    expect(parseManifest({ time: 'dusk', background: 'x.mp4', clips: [] }, 'island').ok).toBe(false)
    const r = parseManifest({ time: 'noon', background: 'b.mp4', clips: [{ name: 'A', frames: 10, file: '../etc/passwd', x: 0, y: 0, w: 1, h: 1 }, { name: 'B', frames: 10, file: 'b.webm', x: 0, y: 0, w: 1, h: 1 }] }, 'island')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(Object.keys(r.manifest.clips)).toEqual(['B'])
      expect(r.problems.join()).toContain('A')
    }
  })
})

describe('片段图找路', () => {
  it('站 ↔ 篝火坐、花箱', () => {
    expect(route(ISLAND.noon!, 'stand', 'fire_seat')).toEqual(['W_stand_fire', 'C3_fire_in'])
    expect(route(ISLAND.night!, 'fire_seat', 'stand')).toEqual(['C3_fire_out', 'W_fire_stand'])
    expect(route(ISLAND.morning!, 'planter', 'stand')).toEqual(['W_planter_stand'])
    expect(route(ISLAND.morning!, 'stand', 'fire_seat')).toBeNull()
    expect(route(ISLAND.night!, 'stand', 'stand')).toEqual([])
  })
})

describe('岛屿状态机（SPEC-DS-9）', () => {
  const scen: Record<string, string[]> = {}
  afterAll(() => {
    evidence.scenarios = scen
  })
  const rec = (k: string, steps: SimStep[]) => (scen[k] = names(steps))

  it('冷启动：白天站着待机，夜里直接坐在篝火旁，都由播放器淡入', () => {
    const m = simulate({ time: 'morning', steps: 1 })
    expect(m[0]!.d).toMatchObject({ clip: 'A1_idle', fadeIn: 12, bg: { mode: 'restart' } })
    const n = simulate({ time: 'night', steps: 1 })
    expect(n[0]!.d).toMatchObject({ clip: 'C3_fire_loop', fadeIn: 12 })
  })
  it('提醒 → 挥手，播完回原来的循环', () => {
    const s = simulate({ time: 'morning', steps: 4, events: { 1: 'reminder' } })
    rec('早上提醒', s)
    expect(names(s)).toEqual(['A1_idle', 'B2_wave', 'A1_idle', 'A1_idle'])
    expect(s[1]!.d.serves).not.toBeNull()
    expect(s[1]!.state.events).toHaveLength(0)
  })
  it('完成 → 欢呼', () => {
    const s = simulate({ time: 'noon', steps: 3, events: { 1: 'task_done' } })
    rec('中午完成', s)
    expect(names(s)).toEqual(['A1_idle', 'B3_cheer', 'A1_idle'])
  })
  it('晚上空闲 → 走到篝火坐下，一直坐着', () => {
    const s = simulate({ time: 'night', steps: 6, setup: (x) => ({ ...x, node: 'stand' }) })
    rec('晚上空闲', s)
    expect(names(s)).toEqual(['A1_idle', 'W_stand_fire', 'C3_fire_in', 'C3_fire_loop', 'C3_fire_loop', 'C3_fire_loop'])
  })
  it('坐在篝火时完成一项：起身走回 stand 欢呼，再回去坐（用户 12-13 定）', () => {
    const s = simulate({ time: 'night', steps: 8, events: { 1: 'task_done' } })
    rec('篝火旁完成', s)
    expect(names(s)).toEqual(['C3_fire_loop', 'C3_fire_out', 'W_fire_stand', 'B3_cheer', 'W_stand_fire', 'C3_fire_in', 'C3_fire_loop', 'C3_fire_loop'])
  })
  it('坐着不动的策略：坐着时的提醒不播', () => {
    const policy = { ...DEFAULT_POLICY, seatedEvents: 'stay' as const }
    const s = simulate({ time: 'night', steps: 3, events: { 1: 'reminder' }, policy })
    expect(names(s)).toEqual(['C3_fire_loop', 'C3_fire_loop', 'C3_fire_loop'])
    expect(s[1]!.state.events).toHaveLength(0)
  })
  it('截止风险（夜里坐着）→ 起身小跑回屋；空一圈后在 stand 淡入，再回篝火', () => {
    const s = simulate({ time: 'night', steps: 7, events: { 1: 'deadline_risk' } })
    rec('夜里坐着截止风险', s)
    expect(names(s)).toEqual(['C3_fire_loop', 'C3_fire_out', 'B4_rush', '(空场)', 'A1_idle', 'W_stand_fire', 'C3_fire_in'])
    expect(s[2]!.state.node).toBe('door')
    expect(s[3]!.d.phaseLock).toBe(true)
    expect(s[4]!.d.fadeIn).toBe(12)
  })
  it('截止风险（夜里站着）→ 先走到篝火再跑', () => {
    const s = simulate({ time: 'night', steps: 3, setup: (x) => ({ ...x, node: 'stand' }), events: { 1: 'deadline_risk' } })
    rec('夜里站着截止风险', s)
    expect(names(s)).toEqual(['A1_idle', 'W_stand_fire', 'B4_rush'])
  })
  it('截止风险（白天，没有小跑）→ 挥手', () => {
    const s = simulate({ time: 'morning', steps: 3, events: { 1: 'deadline_risk' } })
    expect(names(s)).toEqual(['A1_idle', 'B2_wave', 'A1_idle'])
  })
  it('截止风险优先于先来的提醒', () => {
    const s = simulate({ time: 'night', steps: 4, setup: (x) => pushEvent({ ...x, node: 'stand' }, { id: 99, kind: 'reminder', at: 1_000_000 }), events: { 0: 'deadline_risk' } })
    expect(names(s).slice(0, 3)).toEqual(['A1_idle', 'W_stand_fire', 'B4_rush'])
  })
  it('在花箱时来了完成：浇花不做了，走回 stand 欢呼', () => {
    const s = simulate({ time: 'morning', steps: 5, setup: (x) => forceInsert(x, { kind: 'clip', clip: 'C1b_water' }), events: { 2: 'task_done' } })
    rec('花箱路上完成', s)
    expect(names(s)).toEqual(['A1_idle', 'W_stand_planter', 'W_planter_stand', 'B3_cheer', 'A1_idle'])
  })
  it('浇花一趟：走过去、浇、走回', () => {
    const s = simulate({ time: 'morning', steps: 5, setup: (x) => forceInsert(x, { kind: 'clip', clip: 'C1b_water' }) })
    expect(names(s)).toEqual(['A1_idle', 'W_stand_planter', 'C1b_water', 'W_planter_stand', 'A1_idle'])
  })
  it('连着完成几项只欢呼一次；等了 90 秒的事件丢掉', () => {
    const rng = seeded(3)
    let s = initialIsland('noon', ISLAND, rng)
    s = pushEvent(s, { id: 1, kind: 'task_done', at: 0 })
    s = pushEvent(s, { id: 2, kind: 'task_done', at: 10 })
    s = pushEvent(s, { id: 3, kind: 'reminder', at: 20 })
    expect(s.events.map((e) => e.id)).toEqual([2, 3])
    const { state, dropped } = expireEvents(s, 20 + 90_001)
    expect(dropped.map((e) => e.id)).toEqual([2, 3])
    expect(state.events).toEqual([])
    // 桌面一直被挡住：事件过期，人物不会一口气补播
    const steps = simulate({ time: 'noon', steps: 3, events: { 1: 'task_done' }, idleMs: 200_000, setup: (x) => x })
    expect(names(steps)[1]).toBe('B3_cheer')
  })
})

describe('换时段（SPEC-DS-2 的时机）', () => {
  it('站着待机时：A1 圈边界交叉淡化，两路都从第 1 帧开始', () => {
    const s = simulate({ time: 'morning', steps: 3, targets: { 1: 'noon' } })
    expect(names(s)).toEqual(['A1_idle', 'A1_idle', 'A1_idle'])
    expect(s[1]!.d).toMatchObject({ variant: 'noon', crossFrom: { variant: 'morning', frames: 24 }, bg: { file: 'bg_noon.mp4', mode: 'continue', fade: 24 } })
    expect(s[2]!.d.crossFrom).toBeNull()
    expect(s[2]!.state.time).toBe('noon')
  })
  it('坐着（午 → 夜）：C3_fire_loop 圈边界交叉淡化', () => {
    const s = simulate({ time: 'noon', steps: 2, setup: (x) => ({ ...x, node: 'fire_seat', fireLoopsLeft: 5 }), targets: { 1: 'night' } })
    expect(s[1]!.d).toMatchObject({ clip: 'C3_fire_loop', variant: 'night', crossFrom: { variant: 'noon' } })
  })
  it('坐着（夜 → 早，早上没有篝火）：先起身走回，再在 A1 换', () => {
    const s = simulate({ time: 'night', steps: 4, targets: { 1: 'morning' } })
    expect(names(s)).toEqual(['C3_fire_loop', 'C3_fire_out', 'W_fire_stand', 'A1_idle'])
    expect(s[1]!.d.variant).toBe('night')
    expect(s[3]!.d).toMatchObject({ variant: 'morning', crossFrom: { variant: 'night' } })
  })
  it('在花箱（早 → 午）：先走回 stand 再换', () => {
    const s = simulate({ time: 'morning', steps: 4, setup: (x) => forceInsert(x, { kind: 'clip', clip: 'C1b_water' }), targets: { 2: 'noon' } })
    expect(names(s)).toEqual(['A1_idle', 'W_stand_planter', 'W_planter_stand', 'A1_idle'])
    expect(s[3]!.d.variant).toBe('noon')
    // 早上的浇花到了中午作废，不会卡住以后的空闲动作
    expect(s[3]!.state.pendingInsert).toBeNull()
  })
  it('事件优先于换时段', () => {
    const s = simulate({ time: 'morning', steps: 3, targets: { 1: 'noon' }, events: { 1: 'reminder' } })
    expect(s[1]!.d).toMatchObject({ clip: 'B2_wave', variant: 'morning' })
    expect(s[2]!.d).toMatchObject({ clip: 'A1_idle', variant: 'noon', crossFrom: { variant: 'morning' } })
  })
  it('时段边界：早 = 开始安排到 11:00，午 11–17，夜其余', () => {
    expect(islandTimeAt(6 * 60 + 59, 7 * 60)).toBe('night')
    expect(islandTimeAt(7 * 60, 7 * 60)).toBe('morning')
    expect(islandTimeAt(11 * 60, 7 * 60)).toBe('noon')
    expect(islandTimeAt(16 * 60 + 59, 7 * 60)).toBe('noon')
    expect(islandTimeAt(17 * 60, 7 * 60)).toBe('night')
    expect(islandTimeAt(23 * 60, 7 * 60)).toBe('night')
  })
})

describe('空闲动作', () => {
  it('早上每 3–5 圈 A1 插一个，同一个不连着；中午喂鸟和去篝火坐', () => {
    for (const time of ['morning', 'noon'] as const) {
      const s = simulate({ time, steps: 600, seed: 7 })
      const inserts: { at: number; what: string }[] = []
      let gap = 0
      const gaps: number[] = []
      for (const [i, x] of s.entries()) {
        const c = x.d.clip!
        if (c === 'A1_idle') gap++
        const ins = ['A3_stretch', 'C1a_yawn', 'C1b_water', 'C2b_feed'].includes(c) ? c : c === 'W_stand_fire' ? 'fire' : null
        if (ins) {
          inserts.push({ at: i, what: ins })
          gaps.push(gap)
          gap = 0
        }
      }
      expect(inserts.length).toBeGreaterThan(50)
      for (let i = 1; i < inserts.length; i++) expect(inserts[i]!.what).not.toBe(inserts[i - 1]!.what)
      // 第一个插入之后，每两次之间的 A1 圈数在 3–5（从篝火 / 花箱回来的那圈也算）
      for (const g of gaps.slice(1)) expect(g).toBeGreaterThanOrEqual(3)
      for (const g of gaps.slice(1)) expect(g).toBeLessThanOrEqual(6)
      const kinds = new Set(inserts.map((x) => x.what))
      expect([...kinds].sort()).toEqual(time === 'morning' ? ['A3_stretch', 'C1a_yawn', 'C1b_water'] : ['C2b_feed', 'fire'])
      evidence[`inserts_${time}`] = { steps: 600, inserts: inserts.length, kinds: [...kinds].sort(), maxGap: Math.max(...gaps.slice(1)), minGap: Math.min(...gaps.slice(1)) }
    }
  })
})

/** 不变量：下一段从上一段的终点开始（淡入 / 空场 / 强制除外），只用当前时段清单里的片段，只在循环片段上换时段 */
function checkInvariants(prev: { node: string; time: string; hidden: boolean }, d: Decision): string | null {
  if (d.clip === null) return prev.node === 'door' ? null : `不在门口却空场`
  const m = ISLAND[d.variant]
  const c = m?.clips[d.clip]
  if (!c) return `${d.variant} 没有 ${d.clip}`
  if (d.variant !== prev.time) {
    if (!d.crossFrom && !d.fadeIn) return `没交叉淡化就换了时段：${d.clip}`
    if (d.crossFrom && !c.loop) return `在非循环片段上换时段：${d.clip}`
  }
  if (d.fadeIn > 0) return null
  if (startNode(c) !== prev.node) return `${d.clip} 从 ${startNode(c)} 开始，人物在 ${prev.node}`
  return null
}

describe('长跑（1 万步，随机事件、随机换时段）', () => {
  it('不变量全过', () => {
    const rng = seeded(2026)
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rng() * xs.length)]!
    let s = initialIsland('morning', ISLAND, rng)
    let now = 0
    let target: IslandTime = 'morning'
    let id = 0
    const errors: string[] = []
    const counts: Record<string, number> = {}
    let switches = 0
    let served = 0
    let expired = 0
    let prev = { node: s.node, time: s.time as string, hidden: true }
    for (let k = 0; k < 10_000; k++) {
      const r = rng()
      if (r < 0.08) s = pushEvent(s, { id: ++id, kind: pick(['reminder', 'task_done', 'deadline_risk'] as const), at: now })
      if (r > 0.97) target = pick(['morning', 'noon', 'night'] as const)
      const ex = expireEvents(s, now)
      expired += ex.dropped.length
      s = ex.state
      const ctx = { manifests: ISLAND, target, now }
      const d = k === 0 ? enterIsland(s, ctx) : decideIsland(s, ctx)
      const err = checkInvariants(prev, d)
      if (err) errors.push(`第 ${k} 步：${err}`)
      if (d.crossFrom) switches++
      if (d.serves !== null) served++
      counts[d.clip ?? '(空场)'] = (counts[d.clip ?? '(空场)'] ?? 0) + 1
      s = startedIsland(s, d, { ...ctx, rng })
      prev = { node: s.node, time: s.time, hidden: s.node === 'door' }
      now += ((d.clip ? ISLAND[d.variant]!.clips[d.clip]!.frames : 192) / 24) * 1000
      if (d.clip && endNode(ISLAND[d.variant]!.clips[d.clip]!) !== s.node && s.node !== 'door') errors.push(`第 ${k} 步：位置记错`)
    }
    evidence.soak = { steps: 10_000, seed: 2026, errors: errors.length, timeSwitches: switches, eventsServed: served, eventsExpired: expired, clips: counts }
    expect(errors.slice(0, 5)).toEqual([])
    expect(switches).toBeGreaterThan(50)
    expect(served).toBeGreaterThan(300)
  })
})

describe('教室', () => {
  it('进教室：两层都从第 1 帧、背景重新开始、播放器淡入；伊蕾娜和背景同相位', () => {
    const ds = enterClassroom(ALL.classroom!)
    expect(ds.map((d) => [d.layer, d.clip, d.fadeIn, d.bg.mode])).toEqual([
      ['elaina', 'B5_listen', 12, 'restart'],
      ['teacher', 'T1_lecture', 12, 'restart'],
    ])
    const s = initialClassroom(seeded(1))
    expect(decideClassroom(s, 'elaina', ALL).phaseLock).toBe(true)
  })
  it('老师：T1 播 2–3 圈插一次 T2，播完回 T1', () => {
    const rng = seeded(5)
    let s = initialClassroom(rng)
    const seq: string[] = []
    s = startedClassroom(s, enterClassroom(ALL.classroom!)[1]!, rng)
    seq.push(s.teacher!)
    for (let i = 0; i < 40; i++) {
      const d = decideClassroom(s, 'teacher', ALL)
      s = startedClassroom(s, d, rng)
      seq.push(d.clip!)
    }
    let run = 0
    for (const c of seq) {
      if (c === 'T1_lecture') run++
      else {
        expect(c).toBe('T2_pace')
        expect(run).toBeGreaterThanOrEqual(2)
        expect(run).toBeLessThanOrEqual(3)
        run = 0
      }
    }
    expect(seq.filter((c) => c === 'T2_pace').length).toBeGreaterThan(8)
    evidence.classroom_teacher = seq.join(' ')
  })
})

describe('木屋', () => {
  const runCabin = (entry: Parameters<typeof enterCabin>[1], script: Record<number, (s: ReturnType<typeof initialCabin>) => ReturnType<typeof initialCabin>>, steps: number) => {
    let s = initialCabin()
    const out: Decision[] = []
    for (let k = 0; k < steps; k++) {
      if (script[k]) s = script[k]!(s)
      const d = k === 0 ? enterCabin(s, entry, ALL) : decideCabin(s, ALL)
      s = startedCabin(s, d, ALL)
      out.push(d)
    }
    return { out, state: s }
  }
  it('一晚：进门、坐下、学习（完成任务插 B6、换机位）、睡觉、起床、出门', () => {
    const { out } = runCabin(
      'door',
      { 3: cabinTaskDone, 4: (s) => cabinTaskDone(cabinTaskDone(s)), 6: (s) => cabinCam(s, 'A_right34'), 9: (s) => cabinWant(s, 'sleep'), 13: (s) => cabinWant(s, 'wake') },
      22,
    )
    const seq = out.map((d) => `${d.clip ?? '(空场)'}${d.cam !== 'main' ? `@${d.cam}` : ''}`)
    evidence.cabin_night = seq
    expect(seq).toEqual([
      'W_door_desk',
      'A4_sit',
      'B1_study@E_monitor',
      'B6_smile@E_monitor',
      // 连着完成的几项排队：一圈 B1 之后播一次 B6（14 号改的；机位在 B1 圈边界换）
      'B1_study@E_monitor',
      'B6_smile@E_monitor',
      'B1_study@A_right34',
      'B6_smile@A_right34',
      'B1_study@A_right34',
      'A4_up',
      'W_desk_bed',
      'D2_sleep',
      'D2_sleep',
      'D2_sleep',
      'W_bed_window',
      'G6_curtain',
      'W_window_hat',
      'G5_hat',
      'W_hat_door',
      '(空场)',
      '(空场)',
      '(空场)',
    ])
    expect(out[0]!.fadeIn).toBe(0) // W_door_desk 自带淡入
    const d2 = out[11]!
    expect(d2).toMatchObject({ fadeIn: 12, phaseLock: true, bg: { file: 'bg_cabin_late.mp4', mode: 'restart', fade: 12 } })
    expect(out[13]).toMatchObject({ clip: 'D2_sleep', fadeOut: 12 }) // 要起床了：这一圈淡出
    expect(out[14]).toMatchObject({ clip: 'W_bed_window', bg: { file: 'bg_cabin_dawn_closed.mp4', fade: 12 } })
    expect(out[6]!.bg.file).toBe('bg_cabin_night_A_right34.mp4')
    expect(out[16]!.bg.file).toBe('bg_cabin_dawn_open.mp4') // 换背景、帧号接着走
    expect(out[16]!.bg.mode).toBe('continue')
  })
  it('不在学习时完成任务不排 B6；从睡觉进场由播放器淡入、和背景同相位', () => {
    expect(cabinTaskDone({ ...initialCabin(), clip: 'D2_sleep' }).smiles).toBe(0)
    const d = enterCabin(initialCabin(), 'sleep', ALL)
    expect(d).toMatchObject({ clip: 'D2_sleep', fadeIn: 12, phaseLock: true, bg: { mode: 'restart', file: 'bg_cabin_late.mp4' } })
  })
})

describe('Segment 与帧的换算', () => {
  const url = (scene: SceneId, f: string) => `gsd-media://${scene}/${f}`
  it('Decision → Segment：文件、位置、交叉淡化的旧版本、木屋 D2 的播放器淡入淡出', () => {
    const s = simulate({ time: 'morning', steps: 2, targets: { 1: 'noon' } })
    const seg = toSegment(s[1]!.d, ISLAND, 7, url)!
    expect(seg).toMatchObject({ seq: 7, src: 'gsd-media://island/A1_idle_noon.webm', rect: { x: 919, y: 647, w: 724, h: 324 }, frames: 192 })
    expect(seg.cross).toEqual({ src: 'gsd-media://island/A1_idle_morning.webm', rect: { x: 582, y: 517, w: 1060, h: 630 }, frames: 24 })
    expect(seg.bg.src).toBe('gsd-media://island/bg_noon.mp4')
    // D2 睡着的每一圈不淡（14 号修）；进场、起床那一圈才由状态机给淡入 / 淡出
    const d2 = toSegment(decideCabin({ ...initialCabin('sleep'), clip: 'D2_sleep', hidden: false }, ALL), ALL, 1, url)!
    expect([d2.fadeIn, d2.fadeOut]).toEqual([0, 0])
    const wake = toSegment(decideCabin({ ...initialCabin('wake'), clip: 'D2_sleep', hidden: false }, ALL), ALL, 1, url)!
    expect([wake.fadeIn, wake.fadeOut]).toEqual([0, 12])
    // 窗口重建后从中间接着播：不再淡入
    const mid = toSegment(decideCabin({ ...initialCabin(), clip: 'D2_sleep', hidden: false }, ALL), ALL, 1, url, 50)!
    expect([mid.fadeIn, mid.startFrame]).toEqual([0, 50])
    const blank = toSegment({ ...s[0]!.d, clip: null, phaseLock: true }, ISLAND, 2, url)!
    expect(blank).toMatchObject({ src: null, frames: 192, phaseLock: true })
  })
  it('帧号、seek、淡入淡出、交叉淡化、重建后估帧', () => {
    expect(frameOf(0)).toBe(0)
    expect(frameOf(191 / 24)).toBe(191)
    expect(frameOf(7.9583)).toBe(191)
    expect(Math.floor(seekTime(37) * 24)).toBe(37) // seek 到这一帧时间段的中间，不会落到上一帧
    expect(fadeOpacity(0, 192, 12, 0)).toBe(0)
    expect(fadeOpacity(6, 192, 12, 0)).toBe(0.5)
    expect(fadeOpacity(12, 192, 12, 0)).toBe(1)
    expect(fadeOpacity(191, 192, 0, 12)).toBe(0)
    expect(fadeOpacity(179, 192, 0, 12)).toBe(1)
    expect(crossOpacity(0, 24)).toBeCloseTo(1 / 24)
    expect(crossOpacity(23, 24)).toBe(1)
    expect(estimateFrame({ frame: 100, reportedAt: 0, now: 1000, playing: true, frames: 192 })).toBe(124)
    expect(estimateFrame({ frame: 100, reportedAt: 0, now: 1000, playing: false, frames: 192 })).toBe(100)
    expect(estimateFrame({ frame: 180, reportedAt: 0, now: 1000, playing: true, frames: 192 })).toBeNull()
    expect(estimateFrame({ frame: 180, reportedAt: 0, now: 1000, playing: true, frames: 192, loop: true })).toBe(12)
  })
})

afterAll(() => {
  const dir = process.env.GSD_EVIDENCE_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const { soak, ...rest } = evidence
  writeFileSync(join(dir, 'fsm_scenarios.json'), JSON.stringify({ spec: 'SPEC-DS-9（岛屿部分）、SPEC-DS-2 的切换时机', note: '纯逻辑模拟：每步一个片段（片段名，不含人物画面）', ...rest }, null, 1) + '\n')
  writeFileSync(join(dir, 'soak.json'), JSON.stringify({ note: '1 万步随机事件 / 随机换时段，逐步检查：下一段从上一段终点开始、只用当前时段清单里的片段、只在循环片段上交叉淡化换时段', ...(soak as object) }, null, 1) + '\n')
})
