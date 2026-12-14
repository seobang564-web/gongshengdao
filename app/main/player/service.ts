/**
 * 桌面播放器的主进程这头（13 号分支）：持有状态机，给桌面页推「下一段」，收页面的 started / 进度。
 *
 * 分工
 *   页面   只管播：每层两三个 <video> 交替，按帧判断播完，换段时报 started（app/renderer/src/player/）
 *   这里   状态机只按页面实际播了什么推进（started）；每次状态变（片段开始、来事件、时段变、调试面板）重新算各层的下一段，
 *          和已经推过的不一样才再推（带 afterSeq，页面只收和自己正在播的那段对得上的）
 * 窗口重建（重嵌、被销毁重建、页面重载）：新页面 hello → 按最近一次进度 + 过去的时间估出每层播到哪，reset 接着播。
 * 整个进程重启：状态机不持久化，冷启动（夜里坐在篝火旁，其余站着，都淡入）——12 号的约定：各服务从库里状态冷启动。
 *
 * 不引用 electron：时钟、随机数、发消息都从参数来，Vitest 直接测。
 * 日志只记片段名、事件种类、场景、等待毫秒数，不记任务名和提醒的话。
 */
import type { AppEvent } from '@shared/events'
import {
  cabinCam,
  cabinTaskDone,
  cabinWant,
  decideCabin,
  decideClassroom,
  decideIsland,
  enterCabin,
  enterClassroom,
  enterIsland,
  estimateFrame,
  expireEvents,
  forceInsert,
  initialCabin,
  initialClassroom,
  initialIsland,
  ISLAND_TIMES,
  islandTimeAt,
  LOOP_FRAMES,
  pushEvent,
  sameDecision,
  startedCabin,
  startedClassroom,
  startedIsland,
  toSegment,
  type BgLoopReport,
  type CabinEntry,
  type CabinState,
  type ClassroomState,
  type Decision,
  type HistoryEntry,
  type HomeMedia,
  type IslandPolicy,
  type IslandState,
  type IslandTime,
  type LayerId,
  type Manifests,
  type PlayerCommand,
  type PlayerDebugAction,
  type PlayerEventKind,
  type PlayerProgress,
  type PlayerStatus,
  type SceneId,
  type Segment,
  type StartedReport,
  type UrlOf,
  viewOf,
} from '@shared/player'
import type { Logger } from '../log/logger'

const HISTORY = 200
const BG_LOOPS = 400
/** 等待超过这么久记一条日志 */
const STALL_LOG_MS = 200

interface LayerRun {
  seq: number
  d: Decision
  seg: Segment
  startedAt: number
  frame: number
  reportedAt: number
}

export interface PlayerServiceOptions {
  log: Logger
  library: { readonly manifests: Manifests; has(scene: SceneId): boolean }
  urlOf: UrlOf
  /** 推给桌面页（没有桌面窗口时什么都不做） */
  send: (cmd: PlayerCommand) => void
  /** 作息的「几点开始安排」（当天第几分钟）：早上从这里开始 */
  dayStartMin: () => number
  now?: () => number
  rng?: () => number
  debug?: boolean
  policy?: IslandPolicy
}

/** 窗口重建时这段只剩这么几帧就不接着播了（加载要时间，到了也呈现不出新的一帧） */
const RESUME_TAIL = 12

export type StartedListener = (e: { layer: LayerId; d: Decision; report: StartedReport }) => void

export class PlayerService {
  scene: SceneId = 'island'
  island: IslandState | null = null
  classroom: ClassroomState | null = null
  cabin: CabinState | null = null
  forcedTime: IslandTime | null = null
  rate = 1
  private seq = 0
  private evId = 0
  private runs = new Map<LayerId, LayerRun>()
  private proposals = new Map<number, { layer: LayerId; d: Decision; seg: Segment }>()
  private pending = new Map<LayerId, { afterSeq: number; seq: number; d: Decision }>()
  private history: HistoryEntry[] = []
  private bg = { file: null as string | null, frame: 0, reportedAt: 0 }
  bgLoops: BgLoopReport[] = []
  private stalls = 0
  private maxStallMs = 0
  private playing = true
  private lastTarget: IslandTime | null = null
  private listeners: StartedListener[] = []
  /** 自动验收（acceptance.ts）挂上来的状态 */
  acceptanceView: () => PlayerStatus['acceptance'] = () => null
  onAcceptance: ((run: boolean) => void) | null = null

  constructor(private o: PlayerServiceOptions) {}

  private now(): number {
    return this.o.now?.() ?? Date.now()
  }
  private rng(): number {
    return this.o.rng?.() ?? Math.random()
  }
  private get manifests(): Manifests {
    return this.o.library.manifests
  }

  // —— 时段 ——

  autoTime(): IslandTime {
    const d = new Date(this.now())
    return islandTimeAt(d.getHours() * 60 + d.getMinutes(), this.o.dayStartMin())
  }
  /** 应该是哪个时段：调试面板强制的 > 系统时间；这个时段的清单不在就换一个有的 */
  target(): IslandTime {
    const want = this.forcedTime ?? this.autoTime()
    if (this.manifests[want]) return want
    return (['noon', 'night', 'morning'] as const).find((t) => this.manifests[t]) ?? want
  }

  private ready(): string | null {
    if (!this.o.library.has(this.scene)) return `${this.scene} 的视频目录没找到或清单不能用`
    return null
  }

  // —— 页面来了（第一次打开 / 窗口重建） ——

  hello(): PlayerCommand[] {
    const why = this.ready()
    if (why) {
      if (this.scene !== 'island' && this.o.library.has('island')) this.scene = 'island'
      else return [{ kind: 'none', reason: why }]
    }
    if (!this.runs.size) return [this.coldStart('start', 0)]
    return this.resume()
  }

  /** 冷启动 / 切场景：所有层重新开始 */
  private coldStart(reason: 'start' | 'scene', fade: number, entry?: CabinEntry): PlayerCommand {
    const rng = () => this.rng()
    let ds: Decision[]
    if (this.scene === 'classroom') {
      this.classroom = initialClassroom(rng)
      ds = enterClassroom(this.manifests.classroom!)
    } else if (this.scene === 'cabin') {
      this.cabin = initialCabin(entry === 'sleep' ? 'sleep' : 'study')
      ds = [enterCabin(this.cabin, entry ?? 'door', this.manifests)]
    } else {
      const t = this.target()
      this.island = initialIsland(t, this.manifests, rng, this.o.policy)
      this.lastTarget = t
      ds = [enterIsland(this.island, this.ctx())]
    }
    this.runs.clear()
    this.pending.clear()
    this.proposals.clear()
    const segments = ds.map((d) => this.register(d, 0)).filter((s): s is Segment => !!s)
    this.o.log.info('player', reason === 'start' ? '开始播放' : '切场景', { scene: this.scene, layers: segments.map((s) => s.clip) })
    return { kind: 'reset', reason, segments, bgFrame: 0, fade }
  }

  /** 窗口重建后接着播：按最近一次进度估帧 */
  private resume(): PlayerCommand[] {
    const now = this.now()
    const segments: Segment[] = []
    const after: PlayerCommand[] = []
    for (const [layer, run] of this.runs) {
      const f = estimateFrame({ frame: run.frame, reportedAt: run.reportedAt, now, playing: this.playing, frames: run.seg.frames })
      // 离结尾不到 RESUME_TAIL 帧：页面加载完这段已经过去了，直接从下一段开始
      if (f !== null && f < run.seg.frames - RESUME_TAIL) {
        segments.push({ ...run.seg, startFrame: f })
        const p = this.pending.get(layer)
        if (p) {
          const seg = this.proposals.get(p.seq)?.seg
          if (seg) after.push({ kind: 'next', afterSeq: run.seq, segment: seg })
        }
      } else {
        // 这段已经播完了：从下一段的第 1 帧开始（状态机等页面报 started 再推进）
        const d = this.pending.get(layer)?.d ?? this.decide(layer)
        const seg = this.register(d, 0)
        if (seg) segments.push(seg)
      }
    }
    const elapsed = this.playing ? Math.max(0, now - this.bg.reportedAt) : 0
    const bgFrame = Math.floor(this.bg.frame + (elapsed * 24) / 1000) % LOOP_FRAMES
    this.o.log.info('player', '窗口重建，接着播', { scene: this.scene, layers: segments.map((s) => `${s.clip}@${s.startFrame}`), bgFrame })
    return [{ kind: 'reset', reason: 'resume', segments, bgFrame, fade: 0 }, ...after]
  }

  /** Decision → Segment，记下 seq（页面报 started 时按 seq 找回来） */
  private register(d: Decision, startFrame: number): Segment | null {
    const seq = ++this.seq
    const seg = toSegment(d, this.manifests, seq, this.o.urlOf, startFrame)
    if (!seg) {
      this.o.log.warn('player', '清单里找不到片段', { scene: d.scene, variant: d.variant, clip: d.clip })
      return null
    }
    this.proposals.set(seq, { layer: d.layer, d, seg })
    return seg
  }

  // —— 状态机 ——

  private ctx() {
    return { manifests: this.manifests, target: this.target(), now: this.now(), policy: this.o.policy }
  }

  private decide(layer: LayerId): Decision {
    if (this.scene === 'classroom') return decideClassroom(this.classroom!, layer, this.manifests)
    if (this.scene === 'cabin') return decideCabin(this.cabin!, this.manifests)
    const ex = expireEvents(this.island!, this.now())
    if (ex.dropped.length) {
      this.island = ex.state
      this.o.log.info('player', '事件等太久，不播了', { kinds: ex.dropped.map((e) => e.kind) })
    }
    return decideIsland(this.island!, this.ctx())
  }

  /** 页面开始播某一段 */
  started(r: StartedReport): void {
    const p = this.proposals.get(r.seq)
    if (!p || p.layer !== r.layer) return
    const cur = this.runs.get(r.layer)
    if (cur && cur.seq >= r.seq) return
    const d = p.d
    if (d.scene !== this.scene) return
    const now = this.now()
    const rng = () => this.rng()
    if (d.scene === 'island' && this.island) {
      const before = this.island.time
      this.island = startedIsland(this.island, d, { ...this.ctx(), rng })
      if (before !== this.island.time) this.o.log.info('player', '换时段', { from: before, to: this.island.time })
    } else if (d.scene === 'classroom' && this.classroom) this.classroom = startedClassroom(this.classroom, d, rng)
    else if (d.scene === 'cabin' && this.cabin) this.cabin = startedCabin(this.cabin, d, this.manifests)
    if (d.serves !== null) this.o.log.info('player', '为事件播', { clip: d.clip })
    this.runs.set(r.layer, { seq: r.seq, d, seg: p.seg, startedAt: now, frame: p.seg.startFrame, reportedAt: now })
    for (const [k, v] of this.proposals) if (v.layer === r.layer && k <= r.seq) this.proposals.delete(k)
    this.pending.delete(r.layer)
    if (r.prev) {
      if (r.prev.stallMs > 0) this.stalls++
      this.maxStallMs = Math.max(this.maxStallMs, r.prev.stallMs)
      if (r.prev.stallMs >= STALL_LOG_MS) this.o.log.warn('player', '换段时等了', { clip: r.prev.clip, ms: Math.round(r.prev.stallMs) })
    }
    this.history.push({ at: now, layer: r.layer, scene: d.scene, variant: d.variant, clip: d.clip, why: d.why, bgFrame: r.bgFrame, prev: r.prev })
    if (this.history.length > HISTORY) this.history.splice(0, this.history.length - HISTORY)
    for (const f of this.listeners) f({ layer: r.layer, d, report: r })
    this.sendNext(r.layer)
  }

  onStarted(fn: StartedListener): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((x) => x !== fn)
    }
  }

  /** 算某一层的下一段，和推过的不一样才推 */
  private sendNext(layer: LayerId): void {
    const run = this.runs.get(layer)
    if (!run) return
    const d = this.decide(layer)
    const p = this.pending.get(layer)
    if (p && p.afterSeq === run.seq && sameDecision(p.d, d)) return
    const seg = this.register(d, 0)
    if (!seg) return
    this.pending.set(layer, { afterSeq: run.seq, seq: seg.seq, d })
    this.o.send({ kind: 'next', afterSeq: run.seq, segment: seg })
  }

  private refresh(): void {
    for (const layer of this.runs.keys()) this.sendNext(layer)
  }

  // —— 外面来的 ——

  /** 主进程事件总线上的事件（reminder / task_done / deadline_risk） */
  onEvent(e: AppEvent): void {
    if (e.type === 'reminder' || e.type === 'task_done' || e.type === 'deadline_risk') this.push(e.type)
  }

  private push(kind: PlayerEventKind, fake = false): void {
    const at = this.now()
    if (this.scene === 'island' && this.island) this.island = pushEvent(this.island, { id: ++this.evId, kind, at })
    else if (this.scene === 'cabin' && this.cabin && kind === 'task_done') this.cabin = cabinTaskDone(this.cabin)
    this.o.log.info('player', fake ? '调试事件' : '事件', { kind, scene: this.scene })
    this.refresh()
  }

  /** 定时看一眼（每 5 秒）：时段变了、事件过期了 → 重新算 */
  tick(): void {
    if (this.scene !== 'island' || !this.island) return
    const t = this.target()
    const ex = expireEvents(this.island, this.now())
    if (t !== this.lastTarget || ex.dropped.length) {
      this.lastTarget = t
      this.refresh()
    }
  }

  /** 每秒的进度（随 desktop:stats 来） */
  progress(p: PlayerProgress): void {
    const now = this.now()
    for (const l of p.layers) {
      const run = this.runs.get(l.layer)
      if (run && run.seq === l.seq) {
        run.frame = l.frame
        run.reportedAt = now
      }
    }
    this.bg = { file: p.bg.file, frame: p.bg.frame, reportedAt: now }
    if (p.bgLoops.length) {
      this.bgLoops.push(...p.bgLoops)
      if (this.bgLoops.length > BG_LOOPS) this.bgLoops.splice(0, this.bgLoops.length - BG_LOOPS)
    }
  }

  setPlaying(on: boolean): void {
    this.playing = on
  }

  /** 视频目录改了：从头开始 */
  reloadMedia(): void {
    if (!this.o.library.has(this.scene)) this.scene = 'island'
    const why = this.ready()
    this.o.send(why ? { kind: 'none', reason: why } : this.coldStart('start', 0))
  }

  // —— 调试面板 ——

  debug(a: PlayerDebugAction): void {
    switch (a.kind) {
      case 'event':
        this.push(a.event, true)
        return
      case 'time':
        this.forcedTime = a.time
        this.o.log.info('player', '调试：时段', { time: a.time ?? 'auto' })
        this.refresh()
        return
      case 'scene':
        if (!this.o.library.has(a.scene)) return
        this.scene = a.scene
        this.o.send(this.coldStart('scene', 12, a.entry))
        return
      case 'clip':
        if (this.scene === 'island' && this.island) this.island = { ...this.island, forced: a.clip }
        else if (this.scene === 'classroom' && this.classroom) this.classroom = { ...this.classroom, forced: a.clip }
        else if (this.scene === 'cabin' && this.cabin) this.cabin = { ...this.cabin, forced: a.clip }
        this.refresh()
        return
      case 'insert':
        if (this.island) this.island = forceInsert(this.island, a.insert === 'fire' ? { kind: 'fire', loops: 3 } : { kind: 'clip', clip: a.insert })
        this.refresh()
        return
      case 'cabin':
        if (this.cabin) this.cabin = cabinWant(this.cabin, a.want)
        this.refresh()
        return
      case 'cam':
        if (this.cabin) this.cabin = cabinCam(this.cabin, a.cam)
        this.refresh()
        return
      case 'rate':
        this.rate = Math.max(0.25, Math.min(4, a.rate))
        this.o.send({ kind: 'rate', rate: this.rate })
        return
      case 'acceptance':
        this.onAcceptance?.(a.run)
        return
    }
  }

  status(): PlayerStatus {
    const now = this.now()
    const ready = this.ready()
    const m = this.scene === 'island' ? this.manifests[this.island?.time ?? this.target()] : this.manifests[this.scene]
    const layers = [...this.runs.entries()].map(([layer, run]) => {
      const p = this.pending.get(layer)
      const est = estimateFrame({ frame: run.frame, reportedAt: run.reportedAt, now, playing: this.playing, frames: run.seg.frames }) ?? run.seg.frames - 1
      return { layer, clip: run.d.clip, seq: run.seq, frame: est, why: run.d.why, next: p ? (p.d.clip ?? '（空场）') : null, nextWhy: p?.d.why ?? '' }
    })
    const i = this.island
    const c = this.cabin
    return {
      ready: !ready,
      reason: ready,
      scene: this.scene,
      variant: this.scene === 'island' ? (i?.time ?? this.target()) : this.scene,
      autoTime: this.autoTime(),
      forcedTime: this.forcedTime,
      layers,
      island:
        this.scene === 'island' && i
          ? {
              node: i.node,
              events: i.events.map((e) => ({ kind: e.kind, ageS: Math.round((now - e.at) / 1000) })),
              restLoops: i.restLoops,
              insertAfter: i.insertAfter,
              pending: i.pendingInsert ? (i.pendingInsert.kind === 'fire' ? `篝火 ${i.pendingInsert.loops} 圈` : i.pendingInsert.clip) : null,
              fireLoopsLeft: i.fireLoopsLeft,
              lastInsert: i.lastInsert,
            }
          : null,
      cabin: this.scene === 'cabin' && c ? { want: c.want, cam: c.cam, camNext: c.camNext, smiles: c.smiles, out: c.out } : null,
      classroom: this.scene === 'classroom' && this.classroom ? { t1Loops: this.classroom.t1Loops, t2After: this.classroom.t2After } : null,
      clips: m ? m.order.map((n) => m.clips[n]!).map((x) => ({ name: x.name, layer: x.layer, frames: x.frames, loop: x.loop, from: x.from, to: x.to })) : [],
      cams: this.scene === 'cabin' && m?.clips.B1_study ? m.clips.B1_study.cams : [],
      history: this.history.slice(-60),
      stalls: this.stalls,
      maxStallMs: Math.round(this.maxStallMs),
      rate: this.rate,
      playing: this.playing,
      acceptance: this.acceptanceView(),
      debug: !!this.o.debug,
    }
  }

  /** 首页的岛屿：当前时段的背景 + A1 待机（不跑状态机） */
  home(): HomeMedia | null {
    if (!this.o.library.has('island')) return null
    const t = this.target()
    const m = this.manifests[t]
    if (!m?.background) return null
    const a1 = m.clips.A1_idle
    const v = a1 ? viewOf(a1).view : null
    return {
      time: t,
      bg: this.o.urlOf('island', m.background),
      width: m.width,
      height: m.height,
      overlay: v ? { src: this.o.urlOf('island', v.file), x: v.x, y: v.y, w: v.w, h: v.h } : null,
    }
  }

  /** 导出播放记录（调试面板 / 自动验收）：只有片段名、帧数、毫秒，没有画面 */
  report(): Record<string, unknown> {
    return {
      scene: this.scene,
      times: ISLAND_TIMES.filter((t) => this.manifests[t]),
      stalls: this.stalls,
      maxStallMs: Math.round(this.maxStallMs),
      history: this.history,
      bgLoops: this.bgLoops,
    }
  }
}
