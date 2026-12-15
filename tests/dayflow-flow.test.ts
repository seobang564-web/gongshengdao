/**
 * 一天的场景串联（14 号分支，SPEC-DS-9 全部；播放器接入说明第 5、7 节）：
 * 假页面驱动真的 PlayerService（页面每开始一段就报 started），日程状态由测试拨。
 * 每条切换路线逐段核对，最后 1 万步随机长跑查不变量：
 *   换场景只在伊蕾娜不在画面里时发生（上一段是淡出 / 自带淡出 / 空场）；同一场景里岛屿片段首尾位置姿势接得上；
 *   日程稳定以后一定能到目标场景；不卡死。
 * 设了 GSD_EVIDENCE_DIR 时把各路线的片段序列和长跑统计写成 flow_scenarios.json、flow_soak.json（npm run evidence:dayflow）。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { AppEvent, ScheduleState } from '@shared/events'
import { endNode, parseManifest, startNode, type LayerId, type Manifests, type PlayerCommand, type SceneId, type Segment } from '@shared/player'
import { PlayerService, RUSH_HOLD_MS } from '../app/main/player/service'
import type { Logger } from '../app/main/log/logger'

const FIX = join(import.meta.dirname, 'fixtures', 'player')
const SRC: Record<SceneId, string[]> = { island: ['clips_morning.json', 'clips_noon.json', 'clips_night.json'], classroom: ['clips_classroom.json'], cabin: ['clips_cabin.json'] }
const silent: Logger = { info: () => {}, warn: () => {}, error: () => {}, currentFile: () => '' }
function loadAll(): Manifests {
  const m: Manifests = {}
  for (const scene of ['island', 'classroom', 'cabin'] as const)
    for (const f of SRC[scene]) {
      const r = parseManifest(JSON.parse(readFileSync(join(FIX, f), 'utf8')), scene)
      if (r.ok) m[r.manifest.variant] = r.manifest
    }
  return m
}
const MANIFESTS = loadAll()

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

interface Played {
  scene: SceneId
  variant: string
  layer: LayerId
  clip: string | null
  fadeIn: number
  fadeOut: number
  /** 这段是 reset 换场景开始的 */
  reset: boolean
  exit: SceneId | null
}

/** 假页面：收主进程的命令，按要求开始下一段并报 started */
function setup(o: { hour: number; state: ScheduleState; has?: (s: SceneId) => boolean; seed?: number }) {
  let now = new Date(2026, 11, 14, o.hour, 0, 0).getTime()
  let state = o.state
  let forced: ScheduleState | null = null
  const sent: PlayerCommand[] = []
  const player = new PlayerService({
    log: silent,
    library: { manifests: MANIFESTS, has: o.has ?? (() => true) },
    urlOf: (scene, f) => `gsd-media://${scene}/${f}`,
    send: (c) => sent.push(c),
    dayStartMin: () => 7 * 60,
    day: () => ({ state: forced ?? state, forced }),
    forceState: (s) => (forced = s),
    now: () => now,
    rng: seeded(o.seed ?? 7),
  })
  let idx = 0
  const cur = new Map<LayerId, Segment>()
  const pending = new Map<LayerId, Segment>()
  const played: Played[] = []
  const notices: Extract<PlayerCommand, { kind: 'notice' }>[] = []
  const begin = (seg: Segment, reset: boolean) => {
    cur.set(seg.layer, seg)
    pending.delete(seg.layer)
    played.push({ scene: seg.scene, variant: seg.variant, layer: seg.layer, clip: seg.clip, fadeIn: seg.fadeIn, fadeOut: seg.fadeOut, reset, exit: null })
    player.started({ layer: seg.layer, seq: seg.seq, bgFrame: 0, prev: null })
  }
  const pump = () => {
    while (idx < sent.length) {
      const c = sent[idx++]!
      if (c.kind === 'reset') {
        pending.clear()
        cur.clear()
        for (const s of c.segments) begin(s, true)
      } else if (c.kind === 'next') {
        if (cur.get(c.segment.layer)?.seq === c.afterSeq) pending.set(c.segment.layer, c.segment)
      } else if (c.kind === 'notice') notices.push(c)
    }
  }
  sent.push(...player.hello())
  pump()
  /** 伊蕾娜层播完当前这段、开始下一段（时间按这段的长度往前走） */
  const step = (layer: LayerId = 'elaina') => {
    const c = cur.get(layer)
    now += ((c?.frames ?? 192) / 24) * 1000
    const next = pending.get(layer)
    if (!next) throw new Error(`${layer} 没有下一段`)
    begin(next, false)
    pump()
  }
  const steps = (n: number) => {
    for (let i = 0; i < n; i++) step()
  }
  /** 一直播，直到伊蕾娜层开始播 clip（最多 n 段） */
  const until = (pred: (p: Played) => boolean, n = 40) => {
    for (let i = 0; i < n; i++) {
      if (pred(played.at(-1)!)) return
      step()
    }
    throw new Error(`没等到：${JSON.stringify(played.slice(-6))}`)
  }
  const setState = (s: ScheduleState) => {
    state = s
    player.onEvent({ type: 'schedule_state', state: s, since: now, until: null })
    pump()
  }
  const event = (e: AppEvent) => {
    player.onEvent(e)
    pump()
  }
  const elaina = () => played.filter((p) => p.layer === 'elaina')
  const seq = (from = 0) =>
    elaina()
      .slice(from)
      .map((p) => `${p.reset ? '⟳' : ''}${p.scene === 'island' ? '' : p.scene + ':'}${p.clip ?? '空'}${p.fadeIn ? '↑' : ''}${p.fadeOut ? '↓' : ''}`)
  return { player, sent, played, notices, step, steps, until, setState, event, seq, elaina, cur, advance: (ms: number) => (now += ms), pump, getNow: () => now }
}

const scenarios: Record<string, string[]> = {}
const record = (name: string, s: string[]) => (scenarios[name] = s)

describe('冷启动：按日程状态直接进场景（都淡入）', () => {
  const cases: [ScheduleState, number, string[]][] = [
    ['idle', 9, ['⟳A1_idle↑']],
    ['idle', 20, ['⟳C3_fire_loop↑']],
    ['class', 10, ['⟳classroom:B5_listen↑']],
    ['study', 20, ['⟳cabin:B1_study↑']],
    ['sleep', 2, ['⟳cabin:D2_sleep↑']],
    ['wake', 7, ['⟳cabin:W_bed_window']],
  ]
  for (const [state, hour, want] of cases)
    it(`${state}（${hour} 点）`, () => {
      const t = setup({ hour, state })
      expect(t.seq()).toEqual(want)
    })
  it('木屋、教室没有视频：都在岛上', () => {
    const t = setup({ hour: 10, state: 'class', has: (s) => s === 'island' })
    expect(t.seq()).toEqual(['⟳A1_idle↑'])
  })
})

describe('切换路线', () => {
  it('岛 → 教室 → 岛：A1 这一圈淡出 → 空场 → 换到教室（老师一起进）；下课 B5 淡出 → 回岛', () => {
    const t = setup({ hour: 9, state: 'idle' })
    t.setState('class')
    t.until((p) => p.scene === 'classroom')
    const s = t.seq()
    expect(s).toEqual(['⟳A1_idle↑', 'A1_idle↓', '空', '⟳classroom:B5_listen↑'])
    expect(t.played.filter((p) => p.layer === 'teacher').map((p) => [p.clip, p.fadeIn])).toEqual([['T1_lecture', 12]])
    t.steps(2)
    t.setState('idle')
    t.until((p) => p.scene === 'island')
    record('岛 → 教室 → 岛（早上）', t.seq())
    expect(t.seq().slice(-4)).toEqual(['classroom:B5_listen', 'classroom:B5_listen↓', 'classroom:空', '⟳A1_idle↑'])
  })

  it('晚上篝火 → 学习：C3 淡出 → 从门口进木屋、坐下、学；完成一项插 B6；学完起身淡出 → 回篝火', () => {
    const t = setup({ hour: 19, state: 'idle' })
    t.setState('study')
    t.until((p) => p.clip === 'B1_study')
    t.event({ type: 'task_done', taskId: 1, title: '报告', source: 'card', at: t.getNow() })
    t.until((p) => p.clip === 'B6_smile')
    t.step()
    t.setState('idle')
    t.until((p) => p.scene === 'island')
    const s = t.seq()
    record('晚上篝火 → 木屋学习 → 回篝火', s)
    expect(s).toEqual([
      '⟳C3_fire_loop↑',
      'C3_fire_loop↓',
      '空',
      '⟳cabin:W_door_desk',
      'cabin:A4_sit',
      'cabin:B1_study',
      'cabin:B6_smile',
      'cabin:B1_study',
      'cabin:A4_up↓',
      'cabin:空',
      '⟳C3_fire_loop↑',
    ])
    expect(t.notices).toEqual([])
  })

  it('晚上截止风险（坐在篝火）：起身小跑进门 → 直接进木屋学；30 分钟后没别的安排就回岛', () => {
    const t = setup({ hour: 21, state: 'idle' })
    t.event({ type: 'deadline_risk', reminderId: 1, taskId: 1, title: '报告', deadline: 0, shortfallMinutes: 30, gapMinutes: 30, overdue: false, level: 3 })
    t.until((p) => p.clip === 'B1_study')
    for (let i = 0; i < 5; i++) t.step()
    expect(t.elaina().at(-1)!.clip).toBe('B1_study')
    t.advance(RUSH_HOLD_MS)
    t.player.tick()
    t.pump()
    t.until((p) => p.scene === 'island')
    const s = t.seq()
    record('晚上截止风险 → 木屋学 30 分钟 → 回岛', s)
    expect(s.slice(0, 7)).toEqual(['⟳C3_fire_loop↑', 'C3_fire_out', 'B4_rush', '空', '⟳cabin:W_door_desk', 'cabin:A4_sit', 'cabin:B1_study'])
    expect(s.slice(-3)).toEqual(['cabin:A4_up↓', 'cabin:空', '⟳C3_fire_loop↑'])
  })

  it('中午截止风险（没有小跑）：挥手 → 淡出 → 进木屋学', () => {
    const t = setup({ hour: 13, state: 'idle' })
    t.event({ type: 'deadline_risk', reminderId: 1, taskId: 1, title: '报告', deadline: 0, shortfallMinutes: 30, gapMinutes: 30, overdue: false, level: 3 })
    t.until((p) => p.clip === 'B1_study')
    record('中午截止风险 → 挥手 → 木屋', t.seq())
    expect(t.seq()).toEqual(['⟳A1_idle↑', 'B2_wave', 'A1_idle↓', '空', '⟳cabin:W_door_desk', 'cabin:A4_sit', 'cabin:B1_study'])
  })

  it('学习 → 睡觉 → 起床 → 岛上早上', () => {
    const t = setup({ hour: 22, state: 'study' })
    t.step()
    t.setState('sleep')
    t.until((p) => p.clip === 'D2_sleep')
    t.steps(3)
    t.advance(9 * 3600_000) // 到了第二天早上 7 点多
    t.setState('wake')
    t.until((p) => p.scene === 'island')
    const s = t.seq()
    record('学习 → 睡觉 → 起床 → 岛上', s)
    expect(s).toEqual([
      '⟳cabin:B1_study↑',
      'cabin:B1_study',
      'cabin:A4_up',
      'cabin:W_desk_bed',
      'cabin:D2_sleep↑',
      'cabin:D2_sleep',
      'cabin:D2_sleep',
      'cabin:D2_sleep',
      'cabin:D2_sleep↓',
      'cabin:W_bed_window',
      'cabin:G6_curtain',
      'cabin:W_window_hat',
      'cabin:G5_hat',
      'cabin:W_hat_door',
      'cabin:空',
      '⟳A1_idle↑',
    ])
  })

  it('在岛上到了睡觉时间：淡出 → 直接进木屋睡；在教室里也一样', () => {
    const t = setup({ hour: 22, state: 'idle' })
    t.setState('sleep')
    t.until((p) => p.clip === 'D2_sleep')
    expect(t.seq()).toEqual(['⟳C3_fire_loop↑', 'C3_fire_loop↓', '空', '⟳cabin:D2_sleep↑'])
    const c = setup({ hour: 21, state: 'class' })
    c.setState('sleep')
    c.until((p) => p.clip === 'D2_sleep')
    expect(c.seq()).toEqual(['⟳classroom:B5_listen↑', 'classroom:B5_listen↓', 'classroom:空', '⟳cabin:D2_sleep↑'])
  })

  it('起床那一套走到一半变成上课：先走完出门，再去教室', () => {
    const t = setup({ hour: 7, state: 'wake' })
    t.step()
    t.setState('class')
    t.until((p) => p.scene === 'classroom')
    expect(t.seq()).toEqual(['⟳cabin:W_bed_window', 'cabin:G6_curtain', 'cabin:W_window_hat', 'cabin:G5_hat', 'cabin:W_hat_door', 'cabin:空', '⟳classroom:B5_listen↑'])
  })

  it('要走又不走了（淡出以后日程变回来）：原地淡入', () => {
    const t = setup({ hour: 9, state: 'idle' })
    t.setState('class')
    t.step() // A1↓ 开始
    t.setState('idle')
    t.step()
    expect(t.seq()).toEqual(['⟳A1_idle↑', 'A1_idle↓', 'A1_idle↑'])
  })

  it('刚进门坐下就不学了：直接起身淡出', () => {
    const t = setup({ hour: 20, state: 'idle' })
    t.setState('study')
    t.until((p) => p.clip === 'A4_sit')
    t.setState('idle')
    t.until((p) => p.scene === 'island')
    expect(t.seq().slice(-5)).toEqual(['⟳cabin:W_door_desk', 'cabin:A4_sit', 'cabin:A4_up↓', 'cabin:空', '⟳C3_fire_loop↑'])
  })

  it('人物不做动作的事件给小提示：教室里、木屋没在学习；岛上、木屋学习时完成不给', () => {
    const t = setup({ hour: 10, state: 'class' })
    t.event({ type: 'reminder', reminderId: 1, kind: 'block_start', ref: { kind: 'schedule_block', id: 1 }, title: '背单词', at: 0 } as AppEvent)
    expect(t.notices.map((n) => [n.event, n.title])).toEqual([['reminder', '背单词']])
    const c = setup({ hour: 20, state: 'study' })
    c.event({ type: 'task_done', taskId: 1, title: '', source: 'card', at: 0 })
    expect(c.notices).toEqual([])
    const s = setup({ hour: 2, state: 'sleep' })
    s.event({ type: 'task_done', taskId: 1, title: '报告', source: 'chat', at: 0 })
    expect(s.notices).toHaveLength(1)
    const i = setup({ hour: 9, state: 'idle' })
    i.event({ type: 'task_done', taskId: 1, title: '', source: 'card', at: 0 })
    expect(i.notices).toEqual([])
  })

  it('调试面板切场景关掉串联（13 号的验收照旧）；强制日程状态再打开', () => {
    const t = setup({ hour: 9, state: 'idle' })
    t.player.debug({ kind: 'scene', scene: 'cabin', entry: 'study' })
    t.pump()
    t.steps(3)
    expect(t.elaina().at(-1)!.scene).toBe('cabin')
    expect(t.player.status().flow.on).toBe(false)
    t.player.debug({ kind: 'state', state: 'class' })
    t.pump()
    t.until((p) => p.scene === 'classroom')
    expect(t.player.status().flow).toMatchObject({ on: true, state: 'class', forced: 'class', goal: 'classroom' })
  })
})

// —— 长跑 ——

const STATES: ScheduleState[] = ['wake', 'idle', 'class', 'study', 'sleep']
const soak = { steps: 0, stateChanges: 0, events: 0, sceneSwitches: 0, maxStepsToGoal: 0, byScene: {} as Record<string, number>, errors: [] as string[] }
describe('长跑（1 万步，随机日程状态、随机事件、随机时刻）', () => {
  it('不变量全过', () => {
    const rng = seeded(2026)
    const t = setup({ hour: 9, state: 'idle', seed: 3 })
    let stable = 0
    const N = 10_000
    for (let k = 0; k < N; k++) {
      const r = rng()
      if (r < 0.03) {
        t.setState(STATES[Math.floor(rng() * STATES.length)]!)
        soak.stateChanges++
        stable = 0
      } else if (r < 0.06) {
        const kinds = ['reminder', 'task_done', 'deadline_risk'] as const
        const kind = kinds[Math.floor(rng() * 3)]!
        const e: AppEvent =
          kind === 'task_done'
            ? { type: 'task_done', taskId: 1, title: '', source: 'card', at: 0 }
            : kind === 'reminder'
              ? ({ type: 'reminder', reminderId: 1, kind: 'block_start', ref: { kind: 'schedule_block', id: 1 }, title: '', at: 0 } as AppEvent)
              : { type: 'deadline_risk', reminderId: 1, taskId: 1, title: '', deadline: 0, shortfallMinutes: 1, gapMinutes: 1, overdue: false, level: 1 }
        t.event(e)
        soak.events++
      }
      if (rng() < 0.01) t.advance(Math.floor(rng() * 3 * 3600_000))
      t.player.tick()
      t.pump()
      // 教室的老师层也往前走
      if (t.cur.has('teacher') && rng() < 0.3) t.step('teacher')
      t.step()
      stable++
      const st = t.player.status()
      if (st.flow.goal === st.scene) soak.maxStepsToGoal = Math.max(soak.maxStepsToGoal, 0)
      else if (stable > 60) soak.errors.push(`第 ${k} 步：日程稳定 60 段了还没到 ${st.flow.goal}（在 ${st.scene}）`)
    }
    const el = t.elaina()
    for (let i = 1; i < el.length; i++) {
      const a = el[i - 1]!
      const b = el[i]!
      soak.byScene[b.scene] = (soak.byScene[b.scene] ?? 0) + 1
      if (b.reset) {
        soak.sceneSwitches++
        // 换场景：上一段一定是空场（人物不在画面里）
        if (a.clip !== null) soak.errors.push(`第 ${i} 段：人物还在画面里就换了场景（${a.scene}:${a.clip} → ${b.scene}:${b.clip}）`)
        if (!b.fadeIn && !['W_door_desk', 'W_bed_window'].includes(b.clip ?? '')) soak.errors.push(`第 ${i} 段：进场景没有淡入（${b.clip}）`)
        continue
      }
      if (a.scene !== b.scene) soak.errors.push(`第 ${i} 段：没有 reset 就换了场景`)
      // 岛上同一场景里位置姿势接得上（淡出以后原地淡入的除外）
      if (b.scene === 'island' && a.clip && b.clip && !b.fadeIn && !a.fadeOut) {
        const ca = MANIFESTS[a.variant]!.clips[a.clip]!
        const cb = MANIFESTS[b.variant]!.clips[b.clip]!
        const ea = endNode(ca)
        if (ea !== 'door' && ea !== startNode(cb)) soak.errors.push(`第 ${i} 段：${a.clip}（到 ${ea}）接不上 ${b.clip}（从 ${startNode(cb)}）`)
      }
    }
    // 空场连着太多 = 卡住
    let blanks = 0
    for (const p of el) {
      blanks = p.clip === null ? blanks + 1 : 0
      if (blanks > 3) {
        soak.errors.push('连着 4 段空场')
        break
      }
    }
    soak.steps = N
    expect(soak.errors.slice(0, 5)).toEqual([])
    expect(soak.sceneSwitches).toBeGreaterThan(50)
    expect(Object.keys(soak.byScene).sort()).toEqual(['cabin', 'classroom', 'island'])
  })
})

afterAll(() => {
  const dir = process.env.GSD_EVIDENCE_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  const legend = '⟳ = reset 换场景开始的；↑ 播放器淡入 12 帧；↓ 播放器淡出 12 帧；空 = 空场（人物不在画面里）；没写场景的是岛屿'
  writeFileSync(join(dir, 'flow_scenarios.json'), JSON.stringify({ legend, scenarios }, null, 2) + '\n')
  writeFileSync(join(dir, 'flow_soak.json'), JSON.stringify(soak, null, 2) + '\n')
})
