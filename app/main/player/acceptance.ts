/**
 * 播放器「自动验收」（13 号分支）：调试面板上一个按钮，按 SPEC-DS-9 / DS-2 / DS-3 逐个触发、看桌面页实际播了什么。
 *
 *   每一步：用调试动作（假事件、强制时段、切场景）触发 → 等桌面页报 started 的片段序列和期望一致（超时算没过）
 *   全部做完：汇总背景每一圈的帧数和回绕间隔（SPEC-DS-3）、每次换段的等待和间隔（画面连续），写 JSON
 * 开发版写进仓库 evidence/player/，打包版写到桌面「共生岛播放器验证」。只有片段名、帧数、毫秒，没有画面。
 * 全程按真实速度播，大约 6 分钟；桌面要露着（被挡住会暂停，等的时间会超时）。
 * 14 号加了「一天」几步（DAY_STEPS）：强制日程状态走 早空闲 → 上课 → 下课 → 学习（B6 两次）→ 夜篝火 → 截止风险进屋 → 睡觉 → 起床回岛，
 * 看场景之间「淡出 → 空场 → 淡入」，再加约 5 分钟。13 号那几步手动切场景，跑之前先关掉场景串联。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AcceptanceStep, AcceptanceView, Decision, LayerId, PlayerDebugAction, SegmentReport } from '@shared/player'
import type { Logger } from '../log/logger'
import type { PlayerService } from './service'

interface Seen {
  layer: LayerId
  d: Decision
  prev: SegmentReport | null
  at: number
}

interface StepDef {
  id: string
  title: string
  /** 期望的片段序列（给人看） */
  expect: string
  run: (h: Harness) => Promise<{ ok: boolean; got: string; detail?: string }>
}

class Harness {
  seen: Seen[] = []
  private waiters: (() => void)[] = []
  constructor(
    private player: PlayerService,
    public cancelled: () => boolean,
  ) {}
  push(s: Seen) {
    this.seen.push(s)
    for (const w of this.waiters.splice(0)) w()
  }
  act(a: PlayerDebugAction) {
    this.player.debug(a)
  }
  mark(): number {
    return this.seen.length
  }
  /** 从 mark 起这一层播过的 */
  since(mark: number, layer: LayerId = 'elaina'): Seen[] {
    return this.seen.slice(mark).filter((s) => s.layer === layer)
  }
  /** 等到 pred 成立；超时返回 false */
  async until(pred: () => boolean, timeoutMs: number): Promise<boolean> {
    const end = Date.now() + timeoutMs
    while (!pred()) {
      if (this.cancelled()) return false
      const left = end - Date.now()
      if (left <= 0) return false
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(left, 1000))
        this.waiters.push(() => {
          clearTimeout(t)
          resolve()
        })
      })
    }
    return true
  }
  /** 等这一层从 mark 起出现连续的片段序列 seq（从 seq[0] 第一次出现的地方算起） */
  async sequence(mark: number, seq: (string | null)[], timeoutMs: number, layer: LayerId = 'elaina'): Promise<{ ok: boolean; got: string; match: Seen[] }> {
    let match: Seen[] = []
    const check = () => {
      const s = this.since(mark, layer)
      const i = s.findIndex((x) => x.d.clip === seq[0])
      if (i < 0) return false
      match = s.slice(i, i + seq.length)
      return match.length === seq.length
    }
    const done = await this.until(check, timeoutMs)
    const ok = done && match.every((m, k) => m.d.clip === seq[k])
    return { ok, got: names(this.since(mark, layer)), match }
  }
}

const names = (xs: Seen[]) => xs.map((x) => `${x.d.clip ?? '(空场)'}${x.d.scene === 'island' ? `[${x.d.variant}]` : ''}`).join(' → ') || '（没有）'
const S = 1000

const seqStep = (id: string, title: string, setup: (h: Harness) => void, seq: (string | null)[], timeoutS: number, extra?: (m: Seen[]) => string | null): StepDef => ({
  id,
  title,
  expect: seq.map((x) => x ?? '(空场)').join(' → '),
  run: async (h) => {
    const mark = h.mark()
    setup(h)
    const r = await h.sequence(mark, seq, timeoutS * S)
    const bad = r.ok && extra ? extra(r.match) : null
    return { ok: r.ok && !bad, got: r.got, detail: bad ?? undefined }
  },
})

/** 等某一层开始播 clip（首个满足 pred 的） */
const waitClip = async (h: Harness, mark: number, pred: (s: Seen) => boolean, timeoutS: number, layer: LayerId = 'elaina') => {
  const ok = await h.until(() => h.since(mark, layer).some(pred), timeoutS * S)
  return { ok, got: names(h.since(mark, layer)) }
}

const STEPS: StepDef[] = [
  {
    id: 'island_morning',
    title: '进岛屿（强制早上）：站着待机，播放器淡入',
    expect: 'A1_idle[morning]（淡入）',
    run: async (h) => {
      h.act({ kind: 'time', time: 'morning' })
      const mark = h.mark()
      h.act({ kind: 'scene', scene: 'island' })
      return waitClip(h, mark, (s) => s.d.clip === 'A1_idle' && s.d.variant === 'morning' && s.d.fadeIn > 0, 15)
    },
  },
  seqStep('reminder', '提醒 → 挥手 → 回待机', (h) => h.act({ kind: 'event', event: 'reminder' }), ['B2_wave', 'A1_idle'], 30),
  seqStep('task_done', '完成 → 欢呼 → 回待机', (h) => h.act({ kind: 'event', event: 'task_done' }), ['B3_cheer', 'A1_idle'], 30),
  {
    id: 'planter_event',
    title: '去浇花的路上来了完成：浇花不做了，走回 stand 欢呼',
    expect: 'W_stand_planter → W_planter_stand → B3_cheer → A1_idle',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'insert', insert: 'C1b_water' })
      const w = await waitClip(h, mark, (s) => s.d.clip === 'W_stand_planter', 20)
      if (!w.ok) return w
      h.act({ kind: 'event', event: 'task_done' })
      const r = await h.sequence(mark, ['W_stand_planter', 'W_planter_stand', 'B3_cheer', 'A1_idle'], 30 * S)
      return { ok: r.ok, got: r.got }
    },
  },
  seqStep('water', '浇花一趟：走过去、浇、走回', (h) => h.act({ kind: 'insert', insert: 'C1b_water' }), ['W_stand_planter', 'C1b_water', 'W_planter_stand', 'A1_idle'], 40),
  {
    id: 'morning_to_noon',
    title: '早 → 午（SPEC-DS-2）：在 A1 圈边界交叉淡化',
    expect: 'A1_idle[noon]（和 A1[morning] 交叉淡化 24 帧，背景交叉淡化）',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'time', time: 'noon' })
      return waitClip(h, mark, (s) => s.d.clip === 'A1_idle' && s.d.variant === 'noon' && s.d.crossFrom?.variant === 'morning', 30)
    },
  },
  seqStep('noon_fire', '中午去篝火坐', (h) => h.act({ kind: 'insert', insert: 'fire' }), ['W_stand_fire', 'C3_fire_in', 'C3_fire_loop'], 40),
  seqStep('seated_reminder', '坐在篝火时来了提醒：起身走回挥手', (h) => h.act({ kind: 'event', event: 'reminder' }), ['C3_fire_out', 'W_fire_stand', 'B2_wave', 'A1_idle'], 45),
  {
    id: 'noon_to_night',
    title: '午 → 夜（SPEC-DS-2）＋晚上空闲 → 走到篝火坐下',
    expect: 'A1_idle[night]（交叉淡化）→ W_stand_fire → C3_fire_in → C3_fire_loop',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'time', time: 'night' })
      const r = await h.sequence(mark, ['A1_idle', 'W_stand_fire', 'C3_fire_in', 'C3_fire_loop'], 50 * S)
      const a1 = r.match[0]
      const ok = r.ok && a1?.d.variant === 'night' && a1.d.crossFrom?.variant === 'noon'
      return { ok, got: r.got, detail: r.ok && !ok ? 'A1 不是交叉淡化到夜' : undefined }
    },
  },
  seqStep('seated_task_done', '夜里坐着完成一项：起身走回欢呼，再回去坐', (h) => h.act({ kind: 'event', event: 'task_done' }), ['C3_fire_out', 'W_fire_stand', 'B3_cheer', 'W_stand_fire', 'C3_fire_in', 'C3_fire_loop'], 60),
  seqStep('deadline_risk', '截止风险（夜里坐着）：起身小跑回屋，空一圈后在 stand 淡入', (h) => h.act({ kind: 'event', event: 'deadline_risk' }), ['C3_fire_out', 'B4_rush', null, 'A1_idle'], 60, (m) =>
    m[3]!.d.fadeIn > 0 ? null : '回来的 A1 没有淡入',
  ),
  {
    id: 'night_to_morning',
    title: '夜 → 早（SPEC-DS-2）：早上没有篝火，在 stand 的 A1 交叉淡化',
    expect: '…… → A1_idle[morning]（和夜交叉淡化）',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'time', time: 'morning' })
      return waitClip(h, mark, (s) => s.d.clip === 'A1_idle' && s.d.variant === 'morning' && s.d.crossFrom?.variant === 'night', 60)
    },
  },
  {
    id: 'classroom',
    title: '魔法教室：伊蕾娜 B5 循环、老师 T1；强制 T2 踱步，播完回 T1',
    expect: '伊蕾娜 B5_listen；老师 T1_lecture → T2_pace → T1_lecture',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'scene', scene: 'classroom' })
      const a = await waitClip(h, mark, (s) => s.d.clip === 'B5_listen', 15)
      const b = await waitClip(h, mark, (s) => s.d.clip === 'T1_lecture', 15, 'teacher')
      if (!a.ok || !b.ok) return { ok: false, got: `伊蕾娜 ${a.got}；老师 ${b.got}` }
      h.act({ kind: 'clip', clip: 'T2_pace' })
      const r = await h.sequence(mark, ['T1_lecture', 'T2_pace', 'T1_lecture'], 60 * S, 'teacher')
      const e = h.since(mark, 'elaina')
      const ok = r.ok && e.every((x) => x.d.clip === 'B5_listen') && e.length >= 2
      return { ok, got: `伊蕾娜 ${names(e)}；老师 ${r.got}` }
    },
  },
  {
    id: 'cabin',
    title: '木屋一晚：进门、坐下、学习（完成 → B6、换机位）、睡觉（播放器淡入淡出、和深夜背景同相位）、起床、出门',
    expect: 'W_door_desk → A4_sit → B1 → B6 → B1@A_right34 → A4_up → W_desk_bed → D2 →（淡出）D2 → W_bed_window → G6_curtain → W_window_hat → G5_hat → W_hat_door → (空场)',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'scene', scene: 'cabin', entry: 'door' })
      const st = await waitClip(h, mark, (s) => s.d.clip === 'B1_study', 20)
      if (!st.ok) return st
      h.act({ kind: 'event', event: 'task_done' })
      h.act({ kind: 'cam', cam: 'A_right34' })
      const b6 = await waitClip(h, mark, (s) => s.d.clip === 'B1_study' && s.d.cam === 'A_right34', 30)
      if (!b6.ok) return b6
      h.act({ kind: 'cabin', want: 'sleep' })
      const sl = await waitClip(h, mark, (s) => s.d.clip === 'D2_sleep', 40)
      if (!sl.ok) return sl
      h.act({ kind: 'cabin', want: 'wake' })
      const r = await h.sequence(mark, ['W_bed_window', 'G6_curtain', 'W_window_hat', 'G5_hat', 'W_hat_door', null], 60 * S)
      const all = h.since(mark)
      const order = all.map((x) => x.d.clip)
      const want = ['W_door_desk', 'A4_sit', 'B1_study', 'B6_smile', 'B1_study', 'A4_up', 'W_desk_bed', 'D2_sleep', 'D2_sleep', 'W_bed_window', 'G6_curtain', 'W_window_hat', 'G5_hat', 'W_hat_door', null]
      // B1 可能多转一圈（触发时刚好过了边界）：只看相对顺序
      let k = 0
      for (const c of order) if (c === want[k]) k++
      const d2 = all.filter((x) => x.d.clip === 'D2_sleep')
      const ok = r.ok && k === want.length && d2[0]!.d.fadeIn > 0 && d2.at(-1)!.d.fadeOut > 0
      return { ok, got: names(all), detail: ok ? undefined : `顺序对上 ${k}/${want.length}` }
    },
  },
  {
    id: 'back_to_island',
    title: '回岛屿（时段跟系统时间）',
    expect: 'A1_idle 或 C3_fire_loop（淡入）',
    run: async (h) => {
      h.act({ kind: 'time', time: null })
      const mark = h.mark()
      h.act({ kind: 'scene', scene: 'island' })
      return waitClip(h, mark, (s) => s.d.scene === 'island' && s.d.fadeIn > 0, 15)
    },
  },
]

/** 从 mark 起这一层按顺序出现过 want 里的每一项（中间可以夹别的：多转一圈循环、过渡） */
function inOrder(xs: Seen[], want: ((s: Seen) => boolean)[]): number {
  let k = 0
  for (const x of xs) if (k < want.length && want[k]!(x)) k++
  return k
}
const clip = (name: string | null, scene?: string) => (s: Seen) => s.d.clip === name && (!scene || s.d.scene === scene)
const fadedOut = (s: Seen) => s.d.clip !== null && s.d.fadeOut > 0
const fadedIn = (scene: string) => (s: Seen) => s.d.scene === scene && s.d.clip !== null && s.d.fadeIn > 0

/** 14 号「一天」：强制日程状态，看人物淡出 → 空场 → 换场景淡入，以及到了新场景做什么 */
const dayStep = (id: string, title: string, expect: string, setup: (h: Harness) => void, want: ((s: Seen) => boolean)[], timeoutS: number): StepDef => ({
  id,
  title,
  expect,
  run: async (h) => {
    const mark = h.mark()
    setup(h)
    const ok = await h.until(() => inOrder(h.since(mark), want) === want.length, timeoutS * S)
    const k = inOrder(h.since(mark), want)
    return { ok, got: names(h.since(mark)), detail: ok ? undefined : `顺序对上 ${k}/${want.length}` }
  },
})

const DAY_STEPS: StepDef[] = [
  dayStep(
    'day_idle_morning',
    '一天 · 早上空闲（打开场景串联、强制早上）：在岛屿待机',
    'A1_idle[morning]',
    (h) => {
      h.act({ kind: 'time', time: 'morning' })
      h.act({ kind: 'state', state: 'idle' })
    },
    [(s) => s.d.scene === 'island' && s.d.clip === 'A1_idle' && s.d.variant === 'morning'],
    30,
  ),
  dayStep('day_class', '一天 · 上课：岛上淡出 → 空场 → 魔法教室淡入，听课', '…（淡出）→ (空场) → B5_listen（淡入）', (h) => h.act({ kind: 'state', state: 'class' }), [fadedOut, clip(null), fadedIn('classroom')], 60),
  dayStep('day_after_class', '一天 · 下课：教室淡出 → 空场 → 岛屿淡入待机', 'B5_listen（淡出）→ (空场) → A1_idle（淡入）', (h) => h.act({ kind: 'state', state: 'idle' }), [fadedOut, clip(null), fadedIn('island')], 60),
  {
    id: 'day_study',
    title: '一天 · 学习：岛上淡出 → 木屋进门坐下学习；完成两项 → 两次 B6',
    expect: '…（淡出）→ (空场) → W_door_desk → A4_sit → B1_study → B6_smile → B1_study → B6_smile',
    run: async (h) => {
      const mark = h.mark()
      h.act({ kind: 'state', state: 'study' })
      const st = await waitClip(h, mark, clip('B1_study', 'cabin'), 60)
      if (!st.ok) return st
      h.act({ kind: 'event', event: 'task_done' })
      const one = await h.until(() => h.since(mark).filter(clip('B6_smile')).length >= 1, 40 * S)
      if (!one) return { ok: false, got: names(h.since(mark)), detail: '第一次完成没有 B6' }
      h.act({ kind: 'event', event: 'task_done' })
      const two = await h.until(() => h.since(mark).filter(clip('B6_smile')).length >= 2, 40 * S)
      const want = [fadedOut, clip(null), clip('W_door_desk'), clip('A4_sit'), clip('B1_study'), clip('B6_smile'), clip('B1_study'), clip('B6_smile')]
      const k = inOrder(h.since(mark), want)
      return { ok: two && k === want.length, got: names(h.since(mark)), detail: k === want.length ? undefined : `顺序对上 ${k}/${want.length}` }
    },
  },
  dayStep(
    'day_night_fire',
    '一天 · 晚上空闲（强制夜）：起身出门 → 岛上淡入 → 去篝火坐',
    'A4_up（淡出）→ (空场) → 岛屿淡入 → C3_fire_loop',
    (h) => {
      h.act({ kind: 'time', time: 'night' })
      h.act({ kind: 'state', state: 'idle' })
    },
    [fadedOut, clip(null), fadedIn('island'), clip('C3_fire_loop', 'island')],
    90,
  ),
  dayStep(
    'day_risk',
    '一天 · 截止风险（夜里坐着）：起身小跑回屋 → 木屋进门学习（不再空一圈回岛）',
    'C3_fire_out → B4_rush → (空场) → W_door_desk → A4_sit → B1_study',
    (h) => h.act({ kind: 'event', event: 'deadline_risk' }),
    [clip('C3_fire_out'), clip('B4_rush'), clip(null), clip('W_door_desk', 'cabin'), clip('A4_sit'), clip('B1_study')],
    90,
  ),
  dayStep(
    'day_sleep',
    '一天 · 睡觉：起身走到床边，D2 淡入（晚安模式）',
    'A4_up → W_desk_bed → D2_sleep（淡入）',
    (h) => h.act({ kind: 'state', state: 'sleep' }),
    [clip('A4_up'), clip('W_desk_bed'), (s) => s.d.clip === 'D2_sleep' && s.d.fadeIn > 0],
    60,
  ),
  dayStep(
    'day_wake',
    '一天 · 起床（强制早上）：D2 淡出 → 拉窗帘、戴帽、出门 → 岛上淡入',
    'D2_sleep（淡出）→ W_bed_window → G6_curtain → W_window_hat → G5_hat → W_hat_door → (空场) → 岛屿淡入',
    (h) => {
      h.act({ kind: 'time', time: 'morning' })
      h.act({ kind: 'state', state: 'wake' })
    },
    [(s) => s.d.clip === 'D2_sleep' && s.d.fadeOut > 0, clip('W_bed_window'), clip('G6_curtain'), clip('W_window_hat'), clip('G5_hat'), clip('W_hat_door'), clip(null), fadedIn('island')],
    120,
  ),
]

const ALL_STEPS: StepDef[] = [...STEPS, ...DAY_STEPS]

/** 桌面窗口每秒的计数（desktop/monitor.ts 的时间线，只取用得着的几列） */
export interface PerfPoint {
  t: number
  state: string
  bgFps: number | null
  overlayFps: number | null
  dropped: number | null
  cpu: number
  gpuCpu: number
}

/** 验收期间、在播放的那些秒：背景 / 人物层帧率、丢帧、CPU（SPEC-DS-10 的口径，掉帧和硬解在 Windows 上看这个） */
export function perfSummary(points: PerfPoint[], since: number) {
  const ps = points.filter((p) => p.t >= since && p.state === 'play')
  const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).sort((a, b) => a - b)
  const q = (xs: number[], k: number) => (xs.length ? xs[Math.min(xs.length - 1, Math.floor(k * xs.length))]! : null)
  const bg = nums(ps.map((p) => p.bgFps))
  const ov = nums(ps.map((p) => p.overlayFps))
  const dropped = nums(ps.map((p) => p.dropped))
  return {
    seconds: ps.length,
    notPlayingSeconds: points.filter((p) => p.t >= since && p.state !== 'play').length,
    bgFps: { median: q(bg, 0.5), p5: q(bg, 0.05), min: bg[0] ?? null, under20: bg.filter((x) => x < 20).length },
    overlayFps: { median: q(ov, 0.5), p5: q(ov, 0.05), min: ov[0] ?? null },
    droppedTotal: dropped.length ? dropped.at(-1)! - dropped[0]! : null,
    cpu: { median: q(nums(ps.map((p) => p.cpu)), 0.5), p95: q(nums(ps.map((p) => p.cpu)), 0.95) },
    gpuCpu: { median: q(nums(ps.map((p) => p.gpuCpu)), 0.5) },
  }
}

export class PlayerAcceptance {
  private steps: AcceptanceStep[] = ALL_STEPS.map((s) => ({ id: s.id, title: s.title, status: 'pending', expect: s.expect, got: '', detail: '' }))
  private running = false
  private cancel = false
  private file: string | null = null

  constructor(
    private o: {
      player: PlayerService
      log: Logger
      outDir: () => string
      fileName?: string
      perf?: () => { mode: string | null; timeline: PerfPoint[] }
      /** 没过的那一步附上页面播放器当时的状态（各轨道的 video 在干什么） */
      pageState?: () => Promise<unknown>
      /** 倍速跑（只用来查问题；证据要原速） */
      rate?: number
    },
  ) {
    o.player.acceptanceView = () => this.view()
    o.player.onAcceptance = (run) => (run ? void this.run() : (this.cancel = true))
  }

  view(): AcceptanceView | null {
    return this.running || this.file || this.steps.some((s) => s.status !== 'pending') ? { running: this.running, steps: this.steps, file: this.file } : null
  }

  async run(): Promise<string | null> {
    if (this.running) return null
    this.running = true
    this.cancel = false
    this.file = null
    const startedAt = Date.now()
    this.steps = ALL_STEPS.map((s) => ({ id: s.id, title: s.title, status: 'pending', expect: s.expect, got: '', detail: '' }))
    const h = new Harness(this.o.player, () => this.cancel)
    const off = this.o.player.onStarted((e) => h.push({ layer: e.layer, d: e.d, prev: e.report.prev, at: Date.now() }))
    const loopsBefore = this.o.player.bgLoops.length
    const pages: Record<string, unknown> = {}
    if (this.o.rate) this.o.player.debug({ kind: 'rate', rate: this.o.rate })
    this.o.log.info('player', '自动验收开始')
    try {
      // 13 号的步骤手动切场景（场景串联关着），14 号的「一天」再打开
      this.o.player.debug({ kind: 'flow', on: false })
      for (const [i, def] of ALL_STEPS.entries()) {
        const st = this.steps[i]!
        if (this.cancel) {
          st.status = 'skip'
          continue
        }
        st.status = 'running'
        try {
          const r = await def.run(h)
          st.status = r.ok ? 'pass' : 'fail'
          st.got = r.got
          st.detail = r.detail ?? ''
          if (!r.ok && !this.o.player.status().playing) st.detail = `${st.detail ? `${st.detail}；` : ''}桌面画面在暂停（被挡住、锁屏或电池静态），时间没走`
          if (!r.ok && this.o.pageState) pages[def.id] = await this.o.pageState().catch((e: unknown) => String(e))
        } catch (e) {
          st.status = 'fail'
          st.detail = e instanceof Error ? e.message : String(e)
        }
      }
    } finally {
      off()
      this.o.player.debug({ kind: 'time', time: null })
      // 收尾：日程状态回到按真实时间算；场景串联关一下再开（清掉截止风险后的「学习 30 分钟」）
      this.o.player.debug({ kind: 'state', state: null })
      this.o.player.debug({ kind: 'flow', on: false })
      this.o.player.debug({ kind: 'flow', on: true })
      if (this.o.rate) this.o.player.debug({ kind: 'rate', rate: 1 })
      this.running = false
    }
    // 画面连续：每次换段的等待、上一段最后一帧到这一段第一帧的间隔
    const prevs = h.seen.map((s) => s.prev).filter((p): p is SegmentReport => !!p)
    const gaps = prevs.map((p) => p.gapMs).filter((g): g is number => g !== null)
    const stalls = prevs.map((p) => p.stallMs)
    const loops = this.o.player.bgLoops.slice(loopsBefore)
    const loopGaps = loops.map((l) => l.gapMs).filter((g): g is number => g !== null)
    const pct = (xs: number[], q: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))]! : null)
    const summary = {
      passed: this.steps.filter((s) => s.status === 'pass').length,
      failed: this.steps.filter((s) => s.status === 'fail').length,
      seconds: Math.round((Date.now() - startedAt) / 1000),
      swaps: { count: prevs.length, gapMsMedian: pct(gaps, 0.5), gapMsP95: pct(gaps, 0.95), gapMsMax: gaps.length ? Math.max(...gaps) : null, stallsOver0: stalls.filter((x) => x > 0).length, stallMsMax: stalls.length ? Math.max(...stalls) : null },
      // SPEC-DS-3：背景每圈呈现 192 帧、第 192 帧到下一圈第 1 帧的间隔
      bgLoops: { count: loops.length, full192: loops.filter((l) => l.presented === 192).length, presentedMin: loops.length ? Math.min(...loops.map((l) => l.presented)) : null, wrapGapMsMedian: pct(loopGaps, 0.5), wrapGapMsMax: loopGaps.length ? Math.max(...loopGaps) : null },
      segments: { count: prevs.length, fullyPresented: prevs.filter((p) => p.presented >= p.frames).length },
    }
    try {
      const dir = this.o.outDir()
      mkdirSync(dir, { recursive: true })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      this.file = join(dir, this.o.fileName ?? `acceptance_${process.platform}_${stamp}.json`)
      writeFileSync(
        this.file,
        JSON.stringify(
          {
            spec: 'SPEC-DS-9（岛屿部分 + 14 号一天的场景串联）、SPEC-DS-2、SPEC-DS-3：调试面板「自动验收」',
            note: '只有片段名、帧数、毫秒；gapMs = 换段（背景转圈）那一下平均每帧的间隔（上一段最后一帧呈现 → 这一段头几帧，折成每帧；正常 ≈ 41.7 ms ÷ 倍速，60 Hz 屏幕上按 16.7 ms 一格取整）；presented 是这段实际呈现的帧数（等于 frames 就是一帧没掉）；stallMs = 到边界时下一段还没准备好、停在最后一帧等的时间',
            platform: `${process.platform} ${process.arch}`,
            mode: this.o.perf?.().mode ?? null,
            summary,
            perf: this.o.perf ? perfSummary(this.o.perf().timeline, startedAt) : null,
            rate: this.o.rate ?? 1,
            steps: this.steps,
            pageStateOnFail: pages,
            seen: h.seen.map((s) => ({ t: s.at - startedAt, layer: s.layer, scene: s.d.scene, variant: s.d.variant, clip: s.d.clip, cam: s.d.cam, fadeIn: s.d.fadeIn, fadeOut: s.d.fadeOut, cross: s.d.crossFrom?.variant ?? null, prev: s.prev })),
            bgLoops: loops,
          },
          null,
          1,
        ) + '\n',
      )
    } catch (e) {
      this.o.log.error('player', '自动验收结果没写成', { err: e instanceof Error ? e : new Error(String(e)) })
    }
    this.o.log.info('player', '自动验收结束', { passed: summary.passed, failed: summary.failed })
    return this.file
  }
}
