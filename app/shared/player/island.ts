/**
 * 岛屿状态机（13 号分支，SPEC-DS-9；接入说明第 2、6、7 节）。纯函数：时钟（now）和随机数（rng）都由调用方给。
 *
 * 状态 = 位置节点 + 时段 + 当前片段 + 事件队列 + 空闲计数。节点：
 *   stand      门廊台阶前，站（A1 循环）
 *   planter    花箱，站（只是路过：浇完花必须走回 stand）
 *   fire       篝火原木凳前，站（只是路过：坐下或走回）
 *   fire_seat  篝火，坐（C3_fire_loop 循环）
 *   door       木屋门口（B4_rush 跑进门、淡出以后：人物不在画面里）
 *
 * 只在片段播完 / 循环边界做决定（decide），每次都按优先级重新定目标，再沿片段图走最短路过去：
 *   1 事件：截止风险（夜里 B4_rush，白天挥手）> 提醒 / 完成（回 stand 挥手 / 欢呼）
 *   2 日程：14 号的 schedule_state 要去别的场景（leaving）：先回到待机循环（A1 / 篝火 C3），这一圈播放器淡出 12 帧（gone），
 *     主进程在接着的空场段开始时换场景；人物已经不在画面里，换场景不会跳
 *   3 时段：只在下一段是 A1 / C3_fire_loop（两个时段都有）时交叉淡化；不在就先走回去
 *   4 空闲：早午 A1 每 3–5 圈插一个空闲动作（同一个不连着）；夜里去篝火坐
 * started 记下实际播了什么（随机数只在这里用），decide 只看状态，同样的状态给同样的答案。
 */
import { ENTER_FADE, TIME_CROSSFADE, type Decision, type Manifests } from './decision'
import { endsHidden, type ClipDef, type IslandTime, type SceneManifest } from './manifest'

export type IslandNode = 'stand' | 'planter' | 'fire' | 'fire_seat' | 'door'

export const REST_CLIP: Partial<Record<IslandNode, string>> = { stand: 'A1_idle', fire_seat: 'C3_fire_loop' }
export const WAVE = 'B2_wave'
export const CHEER = 'B3_cheer'
export const RUSH = 'B4_rush'

export type PlayerEventKind = 'reminder' | 'task_done' | 'deadline_risk'
export interface QueuedEvent {
  id: number
  kind: PlayerEventKind
  /** 收到的时刻（毫秒） */
  at: number
}
/** 事件等了这么久还没播（桌面被挡住暂停了、人物在很远的地方）就不播了 */
export const EVENT_TTL_MS = 90_000

/** 空闲时插的动作：一段片段（走过去再播），或去篝火坐几圈 */
export type Insert = { kind: 'clip'; clip: string } | { kind: 'fire'; loops: number }

export interface IslandState {
  time: IslandTime
  node: IslandNode
  clip: string | null
  events: QueuedEvent[]
  /** stand 上连续播了几圈 A1（插空闲动作用） */
  restLoops: number
  /** 播够几圈插一个（3–5） */
  insertAfter: number
  lastInsert: string | null
  /** 已经定了要插、还没开始的（浇花要先走过去） */
  pendingInsert: Insert | null
  /** 中午去篝火歇：还要坐几圈 */
  fireLoopsLeft: number
  /** 跑进门以后：空场那一圈播过没有 */
  awayBlankDone: boolean
  /** 调试面板：下一段强制播这个（不管位置姿势） */
  forced: string | null
  /** 14 号：日程要去别的场景（主进程按 schedule_state 设） */
  leaving: boolean
  /** 14 号：为了离开已经淡出了（人物不在画面里，等主进程换场景；不走了就原地淡入） */
  gone: boolean
}

export interface IslandPolicy {
  /** 坐在篝火时来了提醒 / 完成：walk = 起身走回 stand 再挥手 / 欢呼（用户 12-13 定）；stay = 不动 */
  seatedEvents: 'walk' | 'stay'
  insertMin: number
  insertMax: number
  fireMin: number
  fireMax: number
}
export const DEFAULT_POLICY: IslandPolicy = { seatedEvents: 'walk', insertMin: 3, insertMax: 5, fireMin: 3, fireMax: 6 }

export interface IslandCtx {
  manifests: Manifests
  /** 现在应该是哪个时段（系统时间或调试面板强制） */
  target: IslandTime
  now: number
  policy?: IslandPolicy
}

// —— 片段图 ——

export function nodeOf(pos: string, pose: string): IslandNode {
  if (pos === 'fire') return pose === 'seat' ? 'fire_seat' : 'fire'
  return pos === 'planter' || pos === 'door' ? pos : 'stand'
}
export const startNode = (c: ClipDef): IslandNode => nodeOf(c.from, c.poseFrom)
export const endNode = (c: ClipDef): IslandNode => nodeOf(c.to, c.poseTo)

/** 走路、起坐这类换位置 / 姿势的片段（不含跑进门：门口不是可以走去的地方） */
function moves(m: SceneManifest): ClipDef[] {
  return Object.values(m.clips).filter((c) => startNode(c) !== endNode(c) && endNode(c) !== 'door')
}

/** 从 a 到 b 的最短走法（按帧数）；返回片段名的列表，到不了是 null */
export function route(m: SceneManifest, a: IslandNode, b: IslandNode): string[] | null {
  if (a === b) return []
  const dist = new Map<IslandNode, number>([[a, 0]])
  const prev = new Map<IslandNode, ClipDef>()
  const done = new Set<IslandNode>()
  const edges = moves(m)
  for (;;) {
    let cur: IslandNode | null = null
    for (const [n, d] of dist) if (!done.has(n) && (cur === null || d < dist.get(cur)!)) cur = n
    if (cur === null) return null
    if (cur === b) break
    done.add(cur)
    for (const e of edges) {
      if (startNode(e) !== cur) continue
      const t = endNode(e)
      const nd = dist.get(cur)! + e.frames
      if (nd < (dist.get(t) ?? Infinity)) {
        dist.set(t, nd)
        prev.set(t, e)
      }
    }
  }
  const path: string[] = []
  for (let n: IslandNode = b; n !== a; ) {
    const e = prev.get(n)!
    path.unshift(e.name)
    n = startNode(e)
  }
  return path
}

// —— 事件 ——

/** 来了一个事件：同种只留最新一条（连着完成几项只欢呼一次；新的截止风险顶掉旧的） */
export function pushEvent(s: IslandState, e: QueuedEvent): IslandState {
  return { ...s, events: [...s.events.filter((x) => x.kind !== e.kind), e] }
}

/** 过期的事件拿掉；返回拿掉了哪些（记日志） */
export function expireEvents(s: IslandState, now: number): { state: IslandState; dropped: QueuedEvent[] } {
  const dropped = s.events.filter((e) => now - e.at > EVENT_TTL_MS)
  return dropped.length ? { state: { ...s, events: s.events.filter((e) => !dropped.includes(e)) }, dropped } : { state: s, dropped }
}

/** 先处理哪个：截止风险优先，其余按先来后到 */
function nextEvent(s: IslandState, now: number, policy: IslandPolicy): QueuedEvent | null {
  const live = s.events.filter((e) => now - e.at <= EVENT_TTL_MS)
  const usable = policy.seatedEvents === 'stay' && s.node === 'fire_seat' ? live.filter((e) => e.kind === 'deadline_risk') : live
  return usable.find((e) => e.kind === 'deadline_risk') ?? [...usable].sort((a, b) => a.at - b.at)[0] ?? null
}

// —— 空闲动作 ——

/** 这个时段、在 stand 上能插哪些（按清单里有没有） */
export function insertCandidates(m: SceneManifest, time: IslandTime): string[] {
  const has = (n: string) => !!m.clips[n]
  const list =
    time === 'morning' ? ['A3_stretch', 'C1a_yawn', 'C1b_water'] : time === 'noon' ? ['C2b_feed', 'fire'] : []
  return list.filter((n) => (n === 'fire' ? has('C3_fire_loop') && has('W_stand_fire') : has(n)))
}

const randInt = (rng: () => number, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1))

// —— 开始 ——

export function initialIsland(time: IslandTime, manifests: Manifests, rng: () => number, policy = DEFAULT_POLICY): IslandState {
  const m = manifests[time]
  const node: IslandNode = time === 'night' && m?.clips.C3_fire_loop ? 'fire_seat' : 'stand'
  return {
    time,
    node,
    clip: null,
    events: [],
    restLoops: 0,
    insertAfter: randInt(rng, policy.insertMin, policy.insertMax),
    lastInsert: null,
    pendingInsert: null,
    fireLoopsLeft: 0,
    awayBlankDone: false,
    forced: null,
    leaving: false,
    gone: false,
  }
}

/** 进岛屿的第一段（冷启动、调试面板切场景）：所在位置的循环，播放器淡入，背景从第 1 帧开始 */
export function enterIsland(s: IslandState, ctx: IslandCtx): Decision {
  const m = ctx.manifests[s.time]!
  const clip = REST_CLIP[s.node] && m.clips[REST_CLIP[s.node]!] ? REST_CLIP[s.node]! : 'A1_idle'
  return { ...base(s.time, m), clip, fadeIn: ENTER_FADE, bg: { file: m.background!, mode: 'restart', fade: 0 }, why: '进入岛屿' }
}

function base(variant: IslandTime, m: SceneManifest): Decision {
  return {
    scene: 'island',
    variant,
    layer: 'elaina',
    clip: null,
    cam: 'main',
    fadeIn: 0,
    fadeOut: 0,
    crossFrom: null,
    phaseLock: false,
    bg: { file: m.background!, mode: 'continue', fade: 0 },
    serves: null,
    why: '',
  }
}

// —— 决定下一段 ——

export function decideIsland(s: IslandState, ctx: IslandCtx): Decision {
  const policy = ctx.policy ?? DEFAULT_POLICY
  const m = ctx.manifests[s.time]!
  const play = (clip: string, why: string, extra: Partial<Decision> = {}): Decision => ({ ...base(s.time, m), clip, why, ...extra })

  if (s.forced && m.clips[s.forced]) return play(s.forced, `调试：强制播 ${s.forced}`)

  // 为了离开淡出了：还要走就空场等主进程换场景；不走了（日程又变回来）就原地淡入
  if (s.gone) {
    if (s.leaving) return { ...base(s.time, m), clip: null, why: '人物淡出了，等换场景' }
    const clip = REST_CLIP[s.node] && m.clips[REST_CLIP[s.node]!] ? REST_CLIP[s.node]! : 'A1_idle'
    return { ...base(s.time, m), clip, fadeIn: ENTER_FADE, why: '不走了，原地淡入' }
  }

  // 跑进门以后：14 号由主进程换到木屋；没有木屋（或日程不让进）时同 13 号：先空一圈背景，再在 stand 淡入
  if (s.node === 'door') {
    if (!s.awayBlankDone) return { ...base(s.time, m), clip: null, phaseLock: true, why: '跑进门了，岛上空一圈' }
    const tm = ctx.manifests[ctx.target] ?? m
    const variant = tm === m ? s.time : ctx.target
    const switching = variant !== s.time
    return {
      ...base(variant, tm),
      clip: 'A1_idle',
      fadeIn: ENTER_FADE,
      bg: { file: tm.background!, mode: 'continue', fade: switching ? TIME_CROSSFADE : 0 },
      why: '从门口回到 stand（播放器淡入）',
    }
  }

  /** 去播 clip：在它的起点就播，不在就先走第一步 */
  const toward = (clip: string, why: string, extra: Partial<Decision> = {}): Decision => {
    const c = m.clips[clip]!
    const at = startNode(c)
    if (at === s.node) return play(clip, why, extra)
    const path = route(m, s.node, at)
    if (path?.length) return play(path[0]!, `${why}：先走过去（${path.join(' → ')}）`)
    return rest(s.node, `${why}：走不过去，原地待着`)
  }
  /** 回到某个循环 */
  const rest = (node: IslandNode, why: string): Decision => {
    const clip = REST_CLIP[node]
    if (clip && m.clips[clip] && node === s.node) return play(clip, why)
    if (clip && m.clips[clip]) return toward(clip, why)
    // 现在的位置没有循环（花箱、篝火站着）：回 stand
    return toward('A1_idle', why)
  }

  // 1 事件
  const e = nextEvent(s, ctx.now, policy)
  if (e) {
    if (e.kind === 'deadline_risk' && m.clips[RUSH]) return toward(RUSH, '截止风险：小跑回屋', { serves: e.id })
    const clip = e.kind === 'task_done' ? CHEER : WAVE
    const what = e.kind === 'task_done' ? '完成一项：欢呼' : e.kind === 'reminder' ? '提醒：挥手' : '截止风险（白天没有小跑）：挥手'
    if (m.clips[clip]) return toward(clip, what, { serves: e.id })
  }

  // 2 日程：要去别的场景——回到待机循环，这一圈淡出
  if (s.leaving) {
    const goal: IslandNode = (s.node === 'fire' || s.node === 'fire_seat') && m.clips.C3_fire_loop ? 'fire_seat' : 'stand'
    const clip = REST_CLIP[goal]!
    if (s.node === goal && m.clips[clip]) return play(clip, '要离开岛屿：这一圈淡出', { fadeOut: ENTER_FADE })
    return rest(goal, '要离开岛屿：先回到待机')
  }

  // 3 时段：只在下一段是两个时段都有的循环时换
  if (ctx.target !== s.time && ctx.manifests[ctx.target]) {
    const tm = ctx.manifests[ctx.target]!
    const shared = (['stand', 'fire_seat'] as IslandNode[]).filter((n) => REST_CLIP[n] && m.clips[REST_CLIP[n]!] && tm.clips[REST_CLIP[n]!])
    if (shared.includes(s.node)) {
      const clip = REST_CLIP[s.node]!
      return {
        ...base(ctx.target, tm),
        clip,
        crossFrom: { variant: s.time, frames: TIME_CROSSFADE },
        bg: { file: tm.background!, mode: 'continue', fade: TIME_CROSSFADE },
        why: `换时段 ${s.time} → ${ctx.target}（${clip} 交叉淡化）`,
      }
    }
    const goal: IslandNode = (s.node === 'fire' || s.node === 'fire_seat') && shared.includes('fire_seat') ? 'fire_seat' : 'stand'
    return rest(goal, `要换时段 ${s.time} → ${ctx.target}，先回到 ${REST_CLIP[goal]}`)
  }

  // 4 空闲
  if (s.pendingInsert) {
    const ins = s.pendingInsert
    if (ins.kind === 'clip' && m.clips[ins.clip]) return toward(ins.clip, `空闲：${ins.clip}`)
    if (ins.kind === 'fire' && m.clips.C3_fire_loop) return rest('fire_seat', `空闲：去篝火坐 ${ins.loops} 圈`)
  }
  if (s.fireLoopsLeft > 0 && m.clips.C3_fire_loop) return rest('fire_seat', `在篝火歇着（还有 ${s.fireLoopsLeft} 圈）`)
  if (s.time === 'night' && m.clips.C3_fire_loop) return rest('fire_seat', '晚上空闲：篝火旁坐着')
  return rest('stand', '空闲：站着待机')
}

// —— 记下实际播了什么 ——

export function startedIsland(s: IslandState, d: Decision, ctx: IslandCtx & { rng: () => number }): IslandState {
  const policy = ctx.policy ?? DEFAULT_POLICY
  if (d.scene !== 'island') return s
  if (d.clip === null) return { ...s, clip: null, awayBlankDone: true }
  const m = ctx.manifests[d.variant]
  const c = m?.clips[d.clip]
  if (!m || !c) return s
  const n: IslandState = { ...s, time: d.variant as IslandTime, clip: d.clip, node: endNode(c), events: s.events, gone: d.fadeOut > 0 }
  if (s.forced === d.clip) n.forced = null
  if (endsHidden(c) || n.node === 'door') {
    n.node = 'door'
    n.awayBlankDone = false
  }
  if (d.serves !== null) {
    n.events = s.events.filter((e) => e.id !== d.serves)
    // 为事件走开了：还没开始的空闲动作不做了，重新数
    n.pendingInsert = null
    n.fireLoopsLeft = 0
    n.restLoops = 0
  }
  // 坐着不动的策略：坐着时来的提醒 / 完成不播了
  if (policy.seatedEvents === 'stay' && n.node === 'fire_seat') n.events = n.events.filter((e) => e.kind === 'deadline_risk')

  // 换了时段以后用不了的（早上的浇花到了中午）、强制播但这个时段没有的：作废
  if (n.pendingInsert?.kind === 'clip' && !m.clips[n.pendingInsert.clip]) n.pendingInsert = null
  if (n.forced && !m.clips[n.forced]) n.forced = null
  const ins = n.pendingInsert
  if (ins?.kind === 'clip' && ins.clip === d.clip) {
    n.pendingInsert = null
    n.lastInsert = d.clip
    n.restLoops = 0
    n.insertAfter = randInt(ctx.rng, policy.insertMin, policy.insertMax)
  } else if (ins?.kind === 'fire' && d.clip === 'C3_fire_loop') {
    n.pendingInsert = null
    n.lastInsert = 'fire'
    n.fireLoopsLeft = ins.loops
    n.restLoops = 0
    n.insertAfter = randInt(ctx.rng, policy.insertMin, policy.insertMax)
  }
  if (d.clip === 'C3_fire_loop' && n.fireLoopsLeft > 0) n.fireLoopsLeft--

  if (d.clip === 'A1_idle' && n.node === 'stand') {
    n.restLoops = n.restLoops + 1
    if (!n.pendingInsert && n.restLoops >= n.insertAfter) {
      const cands = insertCandidates(m, n.time).filter((x) => x !== n.lastInsert)
      if (cands.length) {
        const pick = cands[Math.floor(ctx.rng() * cands.length)]!
        n.pendingInsert = pick === 'fire' ? { kind: 'fire', loops: randInt(ctx.rng, policy.fireMin, policy.fireMax) } : { kind: 'clip', clip: pick }
      } else n.restLoops = 0
    }
  }
  return n
}

/** 调试面板：下一段强制播某个片段 */
export function forceClip(s: IslandState, clip: string | null): IslandState {
  return { ...s, forced: clip }
}

/** 调试面板：马上插一个空闲动作 */
export function forceInsert(s: IslandState, ins: Insert): IslandState {
  return { ...s, pendingInsert: ins }
}
