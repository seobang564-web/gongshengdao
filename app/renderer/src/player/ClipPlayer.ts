/**
 * 桌面页的分层播放器（13 号分支）：背景一条轨道 + 每个人物层一条轨道，每条轨道三个 <video> 轮着用。
 *
 * 对帧
 *   requestVideoFrameCallback 的 mediaTime × 24 = 现在呈现的是第几帧。所有片段（背景、循环片段也一样）都当一次性播：
 *   不用 loop 属性，播到最后一帧、这一帧显示满一帧的时间以后换到备用的 <video>（已经 seek 到第 1 帧、解码好、透明度 0），
 *   在同一个任务里「旧的藏、新的显 + play」，不会闪黑帧。循环 = 备用的那个预载同一个文件。
 *   ended 事件兜底（掉帧跳过了最后一帧也能换）。
 * 等
 *   到了边界下一段还没准备好 → 停在当前最后一帧等（一次性片段的最后一帧就是中立姿势），等的毫秒数报给主进程。
 *   phaseLock 的段（教室 B5、木屋 D2、空场）只在背景转回第 1 帧时开始：和背景同相位。
 * 背景
 *   换文件（木屋换背景、岛屿换时段）时帧号接着走：预载时按「现在背景第几帧 + 人物这段还剩几帧」预测换的那一刻是第几帧；
 *   restart 从第 1 帧开始（进场景、D2）。fade > 0 时新背景盖在旧的上面逐帧变不透明。
 * 透明度全按帧号算（暂停时不走）；只有切场景的淡出用 CSS 过渡。
 * 页面不懂状态机：主进程推 reset / next，这里每开始一段报 started（在新段第一帧呈现以后，带上一段的统计）。
 */
import {
  crossOpacity,
  fadeOpacity,
  FPS,
  frameOf,
  LOOP_FRAMES,
  seekTime,
  type BgLoopReport,
  type LayerId,
  type PlayerCommand,
  type PlayerProgress,
  type Segment,
  type SegmentReport,
  type StartedReport,
} from '@shared/player'
import { coverFit } from '@shared/desktop'

const FRAME_MS = 1000 / FPS
/** 离结尾还有这么多帧时开始预载下一段 */
const PRELOAD = 48
/** 离结尾不到这么多帧、下一段已经准备好了，就不再换（来不及） */
const LATE = 6
const LOAD_TIMEOUT = 15_000

type Role = 'idle' | 'current' | 'standby' | 'cross' | 'fading' | 'switch'

interface FrameMeta {
  mediaTime: number
  presentedFrames: number
  expectedDisplayTime: number
}

/** play() 被紧接着的 pause() 打断（AbortError）是正常的；别的失败打到控制台 */
function playIt(el: HTMLVideoElement) {
  el.play().catch((e: unknown) => {
    const name = e instanceof Error ? e.name : String(e)
    if (name !== 'AbortError') console.warn('[player] play 失败', name, el.src.split('/').pop())
  })
}

function waitEvent(el: HTMLVideoElement, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (ok: boolean) => {
      el.removeEventListener(name, onOk)
      el.removeEventListener('error', onErr)
      clearTimeout(t)
      if (ok) resolve()
      else reject(new Error(`视频没加载成功：${name}`))
    }
    const onOk = () => done(true)
    const onErr = () => done(false)
    const t = setTimeout(() => done(false), LOAD_TIMEOUT)
    el.addEventListener(name, onOk)
    el.addEventListener('error', onErr)
  })
}

/** 主线程忙时几帧的回调会合成一次：按 presentedFrames 的差数这次呈现了几帧（换了元素就从 1 算起） */
const lastPresented = new WeakMap<Slot, number>()
function countPresented(slot: Slot, m: FrameMeta): number {
  const prev = lastPresented.get(slot)
  lastPresented.set(slot, m.presentedFrames)
  const n = prev === undefined ? 1 : m.presentedFrames - prev
  return n > 0 && n <= 8 ? n : 1
}

/** 一个 <video> */
class Slot {
  el: HTMLVideoElement
  src: string | null = null
  role: Role = 'idle'
  private token = 0
  /** 每呈现一帧回调（只在 role 不是 idle 时有意义，由轨道自己判断） */
  onFrame: ((s: Slot, m: FrameMeta) => void) | null = null
  onEnded: ((s: Slot) => void) | null = null

  constructor(parent: HTMLElement, cls: string) {
    const el = document.createElement('video')
    el.muted = true
    el.playsInline = true
    el.preload = 'auto'
    el.disableRemotePlayback = true
    // 14 号：要读人物层的像素（点人物、找头顶），协议给了跨域头，这里按跨域取，画布才不会被「污染」
    el.crossOrigin = 'anonymous'
    el.className = cls
    el.style.opacity = '0'
    parent.appendChild(el)
    this.el = el
    const loop = (_now: number, m: VideoFrameCallbackMetadata) => {
      this.onFrame?.(this, m)
      el.requestVideoFrameCallback(loop)
    }
    el.requestVideoFrameCallback(loop)
    el.addEventListener('ended', () => this.onEnded?.(this))
  }

  /** 加载并停在第 frame 帧；被新的 load 顶掉或出错返回 false */
  async load(src: string, frame: number): Promise<boolean> {
    const my = ++this.token
    const el = this.el
    el.pause()
    try {
      if (this.src !== src) {
        this.src = src
        el.src = src
        await waitEvent(el, 'loadedmetadata')
        if (my !== this.token) return false
      }
      const t = seekTime(frame)
      if (Math.abs(el.currentTime - t) > 1e-3 || el.readyState < 2) {
        el.currentTime = t
        await waitEvent(el, 'seeked')
      }
      return my === this.token
    } catch {
      if (my === this.token) this.src = null
      return false
    }
  }

  cancel() {
    this.token++
  }

  hide() {
    this.el.pause()
    this.el.style.transition = ''
    this.el.style.opacity = '0'
    this.role = 'idle'
  }

  place(r: { left: number; top: number; width: number; height: number }, z: number) {
    const s = this.el.style
    s.left = `${r.left}px`
    s.top = `${r.top}px`
    s.width = `${r.width}px`
    s.height = `${r.height}px`
    s.zIndex = String(z)
  }
}

interface Geo {
  rect(r: { x: number; y: number; w: number; h: number } | null): { left: number; top: number; width: number; height: number }
}

/** 系统开了「减弱动态效果」（styles.css 末尾把过渡、动画都清零） */
function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

// —— 背景 ——

class BgTrack {
  slots: Slot[]
  cur: Slot | null = null
  frame = 0
  private standby: { slot: Slot; ready: boolean } | null = null
  private sw: { slot: Slot; src: string; frame: number; ready: Promise<boolean>; ok: boolean | null } | null = null
  private fading: { slot: Slot; over: Slot; frames: number; start: number | null } | null = null
  private ending = false
  private timer: number | undefined
  private loopStartPF: number | null = null
  /** 这一圈从第几帧开始（转回来是 0；换背景接着走时是预测的帧号），和第一次回调时的帧号 */
  private loopFrom = 0
  private loopExtra = 0
  private lastPF = 0
  private lastDisplay = 0
  private stallSince: number | null = null
  private wrapGapFrom: number | null = null
  wrapListeners: (() => void)[] = []
  loops: BgLoopReport[] = []
  presentedThisSecond = 0

  constructor(
    parent: HTMLElement,
    private p: ClipPlayer,
  ) {
    this.slots = [0, 1, 2].map(() => new Slot(parent, 'bg'))
    for (const s of this.slots) {
      s.onFrame = (slot, m) => this.onFrame(slot, m)
      s.onEnded = (slot) => slot === this.cur && this.markEnd()
    }
  }

  get src(): string | null {
    return this.cur?.src ?? null
  }

  private free(...not: (Slot | null | undefined)[]): Slot | null {
    return this.slots.find((s) => s.role === 'idle' && !not.includes(s)) ?? null
  }

  private onFrame(slot: Slot, m: FrameMeta) {
    if (slot === this.fading?.slot) return
    if (slot !== this.cur || slot.role !== 'current') return
    const f = frameOf(m.mediaTime)
    this.frame = f
    this.presentedThisSecond += countPresented(slot, m)
    if (this.loopStartPF === null) {
      this.loopStartPF = m.presentedFrames
      // 换上来的那一刻第 loopFrom 帧已经在屏幕上了（回调只报之后的新帧）：算它呈现过
      this.loopExtra = Math.min(1, Math.max(0, f - this.loopFrom))
      if (this.wrapGapFrom !== null) {
        // 上一圈最后一帧 → 这一圈第 f 帧之间隔了 f + 1 帧：折成平均每帧的间隔（正常 ≈ 41.7 ms ÷ 倍速）
        this.loops.push({ ...this.pendingLoop!, gapMs: Math.round(((m.expectedDisplayTime - this.wrapGapFrom) / (f - this.loopFrom + 1)) * 10) / 10 })
        this.pendingLoop = null
        this.wrapGapFrom = null
      }
    }
    this.lastPF = m.presentedFrames
    this.lastDisplay = m.expectedDisplayTime
    if (this.fading && this.fading.over === slot) {
      if (this.fading.start === null) this.fading.start = f
      const k = f - this.fading.start
      slot.el.style.opacity = String(crossOpacity(k, this.fading.frames))
      if (k + 1 >= this.fading.frames) {
        this.fading.slot.hide()
        this.fading = null
      }
    }
    if (f >= LOOP_FRAMES - PRELOAD && !this.standby) this.prepareStandby()
    if (f >= LOOP_FRAMES - 1) this.markEnd(m.expectedDisplayTime)
  }
  private pendingLoop: Omit<BgLoopReport, 'gapMs'> | null = null

  private prepareStandby() {
    const cur = this.cur
    if (!cur?.src) return
    const slot = this.free(this.sw?.slot)
    if (!slot) return
    slot.role = 'standby'
    const sb = { slot, ready: false }
    this.standby = sb
    void slot.load(cur.src, 0).then((ok) => {
      if (this.standby !== sb) return
      sb.ready = ok
      if (!ok) {
        slot.hide()
        this.standby = null
      }
      if (this.ending) this.tryWrap()
    })
  }

  private markEnd(display?: number) {
    if (this.ending) return
    this.ending = true
    const wait = display ? Math.max(0, display + FRAME_MS / this.p.rate - performance.now() - 4) : 0
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.tryWrap(), wait)
  }

  /** 转回第 1 帧（换到备用的同一个文件） */
  tryWrap() {
    if (!this.ending || !this.p.playing) return
    if (!this.standby) this.prepareStandby()
    if (!this.standby?.ready) {
      if (this.stallSince === null) this.stallSince = performance.now()
      return
    }
    const old = this.cur!
    const next = this.standby.slot
    this.standby = null
    this.pendingLoop = { file: fileOf(old.src), presented: this.loopStartPF === null ? 0 : this.lastPF - this.loopStartPF + 1 + this.loopExtra, stallMs: this.stallSince === null ? 0 : Math.round(performance.now() - this.stallSince) }
    this.wrapGapFrom = this.lastDisplay
    this.stallSince = null
    this.show(next, old, 0)
    this.frame = this.loopFrom = 0
    for (const f of this.wrapListeners) f()
  }

  /** next 变成当前：旧的藏起来（fade > 0 时旧的垫在下面，新的逐帧变不透明） */
  private show(next: Slot, old: Slot | null, fade: number) {
    next.role = 'current'
    next.place(this.p.geo.rect(null), fade > 0 ? 2 : 1)
    next.el.playbackRate = this.p.rate
    next.el.style.opacity = fade > 0 ? '0' : '1'
    if (old) {
      if (fade > 0) {
        if (this.fading) this.fading.slot.hide()
        old.role = 'fading'
        old.place(this.p.geo.rect(null), 1)
        this.fading = { slot: old, over: next, frames: fade, start: null }
      } else old.hide()
    }
    this.cur = next
    this.ending = false
    this.loopStartPF = null
    if (this.p.playing) playIt(next.el)
  }

  /** 预载换背景：src 停在 frame（continue 时按预测的帧号，restart 是 0） */
  prepareSwitch(src: string, frame: number): Promise<boolean> {
    if (this.sw && this.sw.src === src && this.sw.frame === frame) return this.sw.ready
    if (this.sw) {
      this.sw.slot.cancel()
      this.sw.slot.hide()
    }
    let slot = this.free(this.standby?.slot)
    if (!slot && this.standby) {
      // 备用的那个让出来（换了背景它也用不上了）
      slot = this.standby.slot
      slot.cancel()
      slot.hide()
      this.standby = null
    }
    if (!slot) return Promise.resolve(false)
    slot.role = 'switch'
    const sw = { slot, src, frame, ready: slot.load(src, frame), ok: null as boolean | null }
    this.sw = sw
    void sw.ready.then((ok) => (sw.ok = ok))
    return sw.ready
  }

  /** 人物换段的那一刻换背景（预载好的） */
  commitSwitch(fade: number): boolean {
    const sw = this.sw
    if (!sw?.ok) return false
    this.sw = null
    if (this.standby) {
      this.standby.slot.cancel()
      this.standby.slot.hide()
      this.standby = null
    }
    this.show(sw.slot, this.cur, fade)
    this.frame = this.loopFrom = sw.frame
    return true
  }

  debug() {
    return {
      frame: this.frame,
      ending: this.ending,
      standby: this.standby ? { ready: this.standby.ready } : null,
      sw: this.sw ? { file: fileOf(this.sw.src), frame: this.sw.frame, ok: this.sw.ok } : null,
      fading: this.fading ? { frames: this.fading.frames, start: this.fading.start } : null,
      slots: this.slots.map((s) => `${s.role}:${fileOf(s.src)}@${frameOf(s.el.currentTime)}${s.el.paused ? '‖' : '▶'}`),
    }
  }

  switchReady(src: string): boolean | null {
    return this.sw && this.sw.src === src ? this.sw.ok : null
  }

  pause() {
    clearTimeout(this.timer)
    for (const s of this.slots) if (s.role === 'current' || s.role === 'fading') s.el.pause()
  }
  resume() {
    for (const s of this.slots) if (s.role === 'current' || s.role === 'fading') playIt(s.el)
    if (this.ending) this.tryWrap()
  }
  setRate(r: number) {
    for (const s of this.slots) s.el.playbackRate = r
  }
  relayout() {
    for (const s of this.slots) if (s.role !== 'idle') s.place(this.p.geo.rect(null), s.role === 'current' && this.fading ? 2 : 1)
  }
  /** 切场景 / 冷启动：直接换成 src 的 frame 帧（fade 用 CSS 过渡） */
  async hardSet(src: string, frame: number): Promise<Slot | null> {
    const slot = this.free(this.cur) ?? this.slots.find((s) => s !== this.cur)!
    slot.cancel()
    slot.role = 'switch'
    const ok = await slot.load(src, frame)
    return ok ? slot : (slot.hide(), null)
  }
  commitHard(slot: Slot, frame: number, fadeFrames: number) {
    if (this.sw) {
      this.sw.slot.cancel()
      this.sw.slot.hide()
      this.sw = null
    }
    if (this.standby) {
      this.standby.slot.cancel()
      this.standby.slot.hide()
      this.standby = null
    }
    const old = this.cur
    if (this.fading) {
      this.fading.slot.hide()
      this.fading = null
    }
    slot.role = 'current'
    slot.place(this.p.geo.rect(null), 2)
    slot.el.playbackRate = this.p.rate
    if (old && fadeFrames > 0) {
      old.place(this.p.geo.rect(null), 1)
      old.role = 'fading'
      slot.el.style.opacity = '0'
      slot.el.style.transition = `opacity ${fadeFrames / FPS / this.p.rate}s linear`
      requestAnimationFrame(() => (slot.el.style.opacity = '1'))
      window.setTimeout(() => {
        if (old.role === 'fading') old.hide()
        slot.el.style.transition = ''
      }, ((fadeFrames / FPS) * 1000) / this.p.rate + 100)
    } else {
      old?.hide()
      slot.el.style.opacity = '1'
    }
    this.cur = slot
    this.frame = this.loopFrom = frame
    this.ending = false
    this.loopStartPF = null
    this.wrapGapFrom = null
    this.pendingLoop = null
    if (this.p.playing) playIt(slot.el)
  }
}

// —— 人物层 ——

interface Current {
  seg: Segment
  slot: Slot | null
  frame: number
  firstPF: number | null
  /** 第一次回调时比开始帧多了几帧（换上来那一刻开始帧已经在屏幕上，回调只报之后的新帧） */
  firstExtra: number
  lastPF: number
  lastDisplay: number
  ending: boolean
  /** 空场 / phaseLock：开始以后背景转过几次 */
  wraps: number
  endWrapMark: number
  stallSince: number | null
  stallMs: number
  /** 等第一帧呈现后再报 started */
  pendingReport: StartedReport | null
  prevDisplay: number | null
  cross: { slot: Slot; frames: number } | null
}

interface Prepared {
  seg: Segment
  slot: Slot | null
  cross: Slot | null
  ok: boolean | null
}

class LayerTrack {
  slots: Slot[]
  cur: Current | null = null
  private pending: Segment | null = null
  private prep: Prepared | null = null
  private timer: number | undefined
  presentedThisSecond = 0
  private wrapCount = 0
  private early: { seg: Segment; afterSeq: number } | null = null
  private reportTimer: number | undefined

  constructor(
    parent: HTMLElement,
    public layer: LayerId,
    private p: ClipPlayer,
    private z: number,
  ) {
    this.slots = [0, 1, 2].map(() => new Slot(parent, `layer ${layer}`))
    for (const s of this.slots) {
      s.onFrame = (slot, m) => this.onFrame(slot, m)
      s.onEnded = (slot) => {
        if (slot === this.cur?.slot && !this.cur.ending) this.markEnd()
      }
    }
    p.bg.wrapListeners.push(() => this.onBgWrap())
  }

  private free(...not: (Slot | null | undefined)[]): Slot | null {
    return this.slots.find((s) => s.role === 'idle' && !not.includes(s)) ?? null
  }

  get framesLeft(): number {
    return this.cur ? this.cur.seg.frames - 1 - this.cur.frame : 0
  }

  debug() {
    const c = this.cur
    return {
      cur: c ? { seq: c.seg.seq, clip: c.seg.clip, frame: c.frame, frames: c.seg.frames, ending: c.ending, phaseLock: c.seg.phaseLock, stallSince: c.stallSince !== null } : null,
      pending: this.pending ? { seq: this.pending.seq, clip: this.pending.clip } : null,
      prep: this.prep ? { seq: this.prep.seg.seq, clip: this.prep.seg.clip, ok: this.prep.ok, phaseLock: this.prep.seg.phaseLock } : null,
      early: this.early ? { afterSeq: this.early.afterSeq, clip: this.early.seg.clip } : null,
      wraps: this.wrapCount,
      slots: this.slots.map((s) => `${s.role}:${fileOf(s.src)}@${frameOf(s.el.currentTime)}${s.el.paused ? '‖' : '▶'}`),
    }
  }

  /** 主进程推来的下一段 */
  setNext(seg: Segment, afterSeq: number) {
    const cur = this.cur
    // reset 还在加载（窗口重建时主进程紧跟着 reset 推 next）：先记着，这段开始时再用
    if (!cur || cur.seg.seq < afterSeq) {
      this.early = { seg, afterSeq }
      return
    }
    if (cur.seg.seq !== afterSeq) return
    if (this.prep?.seg.seq === seg.seq || this.pending?.seq === seg.seq) return
    if (this.prep && this.prep.ok !== false && (cur.ending || this.framesLeft < LATE)) return
    if (this.prep) this.dropPrep()
    this.pending = seg
    if (cur.ending || this.framesLeft <= PRELOAD || cur.seg.clip === null) this.prepare()
  }

  private dropPrep() {
    const pr = this.prep
    if (!pr) return
    for (const s of [pr.slot, pr.cross]) {
      if (!s) continue
      s.cancel()
      s.hide()
    }
    this.prep = null
  }

  private prepare() {
    const seg = this.pending
    if (!seg || this.prep) return
    this.pending = null
    const slot = seg.src ? this.free(this.cur?.slot, this.cur?.cross?.slot) : null
    const cross = seg.cross ? this.free(this.cur?.slot, this.cur?.cross?.slot, slot) : null
    if (seg.src && !slot) {
      // 三个都忙（交叉淡化还没完）：等下一帧再试
      this.pending = seg
      return
    }
    for (const s of [slot, cross]) if (s) s.role = 'standby'
    const pr: Prepared = { seg, slot, cross, ok: null }
    this.prep = pr
    const jobs: Promise<boolean>[] = []
    if (slot && seg.src) jobs.push(slot.load(seg.src, seg.startFrame))
    if (cross && seg.cross) jobs.push(cross.load(seg.cross.src, 0))
    // 背景要换：按「现在第几帧 + 这段还剩几帧」预测换的那一刻
    if (seg.bg.src !== this.p.bg.src || seg.bg.mode === 'restart') {
      // 空场是在背景转回第 1 帧时结束的
      const left = this.cur?.seg.clip === null ? -1 : Math.max(0, this.framesLeft)
      const at = seg.bg.mode === 'restart' ? 0 : left < 0 ? 0 : (this.p.bg.frame + left + 1) % LOOP_FRAMES
      jobs.push(this.p.bg.prepareSwitch(seg.bg.src, at))
    }
    void Promise.all(jobs).then((r) => {
      if (this.prep !== pr) return
      pr.ok = r.every(Boolean)
      if (!pr.ok) console.warn('[player] 下一段没加载成功', seg.clip)
      this.tryFinish()
    })
  }

  private onFrame(slot: Slot, m: FrameMeta) {
    const cur = this.cur
    if (!cur) return
    if (slot === cur.cross?.slot) return
    if (slot !== cur.slot || slot.role !== 'current') return
    const f = frameOf(m.mediaTime)
    cur.frame = f
    this.presentedThisSecond += countPresented(slot, m)
    if (cur.firstPF === null) {
      cur.firstPF = m.presentedFrames
      cur.firstExtra = Math.min(1, Math.max(0, f - cur.seg.startFrame))
      if (cur.pendingReport) {
        const r = cur.pendingReport
        // 上一段最后一帧 → 这一段第 f 帧之间隔了 f − 开始帧 + 1 帧：折成平均每帧的间隔（正常 ≈ 41.7 ms ÷ 倍速）
        if (r.prev && cur.prevDisplay !== null) r.prev.gapMs = Math.round(((m.expectedDisplayTime - cur.prevDisplay) / (f - cur.seg.startFrame + 1)) * 10) / 10
        cur.pendingReport = null
        this.p.report(r)
      }
    }
    cur.lastPF = m.presentedFrames
    cur.lastDisplay = m.expectedDisplayTime
    let a = fadeOpacity(f, cur.seg.frames, cur.seg.fadeIn, cur.seg.fadeOut)
    if (cur.cross) {
      const k = f - cur.seg.startFrame
      const c = crossOpacity(k, cur.cross.frames)
      cur.cross.slot.el.style.opacity = String(1 - c)
      a *= c
      if (k + 1 >= cur.cross.frames) {
        cur.cross.slot.hide()
        cur.cross = null
      }
    }
    slot.el.style.opacity = String(a)
    if (this.pending && !this.prep && this.framesLeft <= PRELOAD) this.prepare()
    if (f >= cur.seg.frames - 1) this.markEnd(m.expectedDisplayTime)
  }

  private markEnd(display?: number) {
    const cur = this.cur
    if (!cur || cur.ending) return
    this.flushReport(cur.seg.seq)
    cur.ending = true
    cur.endWrapMark = this.wrapCount
    if (this.pending && !this.prep) this.prepare()
    const wait = display ? Math.max(0, display + FRAME_MS / this.p.rate - performance.now() - 4) : 0
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.tryFinish(), wait)
  }

  private onBgWrap() {
    this.wrapCount++
    const cur = this.cur
    if (!cur) return
    // 空场：背景转一圈就算播完
    if (cur.seg.clip === null && !cur.ending) {
      cur.ending = true
      cur.endWrapMark = this.wrapCount - 1
    }
    if (cur.ending) this.tryFinish()
  }

  /** 到了边界：下一段准备好了就换，没好就等（停在最后一帧） */
  tryFinish() {
    const cur = this.cur
    if (!cur || !cur.ending || !this.p.playing) return
    if (this.pending && !this.prep) this.prepare()
    const pr = this.prep
    if (!pr || pr.ok === null) {
      if (cur.stallSince === null) cur.stallSince = performance.now()
      return
    }
    // phaseLock：只在背景转回第 1 帧时开始（背景刚转过 1 帧以内也算）
    if (pr.seg.phaseLock && pr.seg.bg.mode !== 'restart' && this.wrapCount === cur.endWrapMark && this.p.bg.frame > 1) return
    if (pr.ok === false) {
      // 加载失败：跳过这段（报 started 让状态机往下走，人物层先藏起来）
      this.prep = null
      if (pr.slot) pr.slot.hide()
      if (pr.cross) pr.cross.hide()
      this.start(pr.seg, null, null, 0)
      return
    }
    this.prep = null
    if (cur.stallSince !== null) cur.stallMs += performance.now() - cur.stallSince
    this.start(pr.seg, pr.slot, pr.cross, 0)
  }

  /** 开始一段（旧的藏起来、背景要换就一起换） */
  start(seg: Segment, slot: Slot | null, cross: Slot | null, cssFade: number) {
    const old = this.cur
    if (seg.bg.src !== this.p.bg.src || seg.bg.mode === 'restart') {
      if (!this.p.bg.commitSwitch(seg.bg.fade)) console.warn('[player] 背景没准备好，先不换', seg.bg.file)
    }
    const prev: SegmentReport | null = old
      ? {
          seq: old.seg.seq,
          clip: old.seg.clip,
          presented: old.firstPF === null ? 0 : old.lastPF - old.firstPF + 1 + old.firstExtra,
          frames: old.seg.frames - old.seg.startFrame,
          stallMs: Math.round(old.stallMs),
          gapMs: null,
        }
      : null
    if (old) {
      clearTimeout(this.timer)
      if (old.cross) old.cross.slot.hide()
      if (old.slot && old.slot !== slot) {
        if (cssFade > 0) this.fadeOutCss(old.slot, cssFade)
        else old.slot.hide()
      }
    }
    const report: StartedReport = { layer: this.layer, seq: seg.seq, bgFrame: this.p.bg.frame, prev }
    this.cur = {
      seg,
      slot,
      frame: seg.startFrame,
      firstPF: null,
      firstExtra: 0,
      lastPF: 0,
      lastDisplay: 0,
      ending: false,
      wraps: 0,
      endWrapMark: this.wrapCount,
      stallSince: null,
      stallMs: 0,
      pendingReport: slot ? report : null,
      prevDisplay: old?.slot && old.lastDisplay ? old.lastDisplay : null,
      cross: cross && seg.cross ? { slot: cross, frames: seg.cross.frames } : null,
    }
    if (slot && seg.rect) {
      slot.role = 'current'
      slot.place(this.p.geo.rect(seg.rect), this.z + 1)
      slot.el.playbackRate = this.p.rate
      slot.el.style.transition = ''
      slot.el.style.opacity = String(fadeOpacity(seg.startFrame, seg.frames, seg.fadeIn, seg.fadeOut) * (seg.cross ? crossOpacity(0, seg.cross.frames) : 1))
      if (this.p.playing) playIt(slot.el)
    }
    if (cross && seg.cross) {
      cross.role = 'cross'
      cross.place(this.p.geo.rect(seg.cross.rect), this.z)
      cross.el.playbackRate = this.p.rate
      cross.el.style.opacity = '1'
      if (this.p.playing) playIt(cross.el)
    }
    // 第一帧一般一两帧时间内就呈现了（这时报，带上衔接的间隔）；万一没有新帧（从最后一帧接着播）也要报，不然状态机不往下走
    window.clearTimeout(this.reportTimer)
    if (slot) this.reportTimer = window.setTimeout(() => this.flushReport(seg.seq), 250)
    const early = this.early
    this.early = null
    if (early && early.afterSeq === seg.seq) queueMicrotask(() => this.setNext(early.seg, early.afterSeq))
    if (!slot) {
      // 空场 / 加载失败：没有画面帧，马上报
      this.p.report(report)
      if (seg.clip !== null) {
        // 加载失败的片段：按它的长度过去
        window.setTimeout(() => this.cur?.seg.seq === seg.seq && this.markEnd(), ((seg.frames / FPS) * 1000) / this.p.rate)
      }
    }
  }

  /** 还没报的 started 现在报（第一帧迟迟没呈现、或者这段已经到头了） */
  private flushReport(seq: number) {
    const cur = this.cur
    if (!cur || cur.seg.seq !== seq || !cur.pendingReport) return
    const r = cur.pendingReport
    cur.pendingReport = null
    this.p.report(r)
  }

  private fadeOutCss(slot: Slot, frames: number) {
    slot.role = 'fading'
    slot.el.style.transition = `opacity ${frames / FPS / this.p.rate}s linear`
    slot.el.style.opacity = '0'
    window.setTimeout(() => slot.role === 'fading' && slot.hide(), ((frames / FPS) * 1000) / this.p.rate + 100)
  }

  /** 切场景 / 窗口重建：直接从 seg 开始（先加载好） */
  async load(seg: Segment): Promise<{ slot: Slot | null; ok: boolean }> {
    this.dropPrep()
    this.pending = null
    if (this.early && this.early.afterSeq !== seg.seq) this.early = null
    if (!seg.src) return { slot: null, ok: true }
    const slot = this.free(this.cur?.slot) ?? this.slots.find((s) => s !== this.cur?.slot)!
    slot.cancel()
    slot.role = 'standby'
    const ok = await slot.load(seg.src, seg.startFrame)
    return { slot, ok }
  }

  /** 这一层不要了（离开教室时的老师层） */
  clear(cssFade: number) {
    this.dropPrep()
    this.pending = null
    this.early = null
    clearTimeout(this.timer)
    const cur = this.cur
    this.cur = null
    if (!cur) return
    if (cur.cross) cur.cross.slot.hide()
    if (cur.slot) {
      if (cssFade > 0) this.fadeOutCss(cur.slot, cssFade)
      else cur.slot.hide()
    }
  }

  pause() {
    clearTimeout(this.timer)
    for (const s of this.slots) if (s.role === 'current' || s.role === 'cross') s.el.pause()
  }
  resume() {
    for (const s of this.slots) if (s.role === 'current' || s.role === 'cross') playIt(s.el)
    if (this.cur?.ending) this.tryFinish()
  }
  setRate(r: number) {
    for (const s of this.slots) s.el.playbackRate = r
  }
  relayout() {
    const cur = this.cur
    if (!cur) return
    if (cur.slot && cur.seg.rect) cur.slot.place(this.p.geo.rect(cur.seg.rect), this.z + 1)
    if (cur.cross && cur.seg.cross) cur.cross.slot.place(this.p.geo.rect(cur.seg.cross.rect), this.z)
  }
}

const fileOf = (src: string | null) => (src ? decodeURIComponent(src.split('/').pop() ?? '') : '')

/** 人物在页面上的位置：头顶中心 (x, top)、脚底 bottom；exact = 按像素算的（false = 按人物层的框估的） */
export interface Figure {
  x: number
  top: number
  bottom: number
  scene: string
  exact: boolean
}

export interface ClipPlayerOptions {
  report: (r: StartedReport) => void
  /** 画面原始尺寸（清单的 resolution） */
  media?: { width: number; height: number }
}

export class ClipPlayer {
  bg: BgTrack
  layers = new Map<LayerId, LayerTrack>()
  playing = true
  rate = 1
  stalls = 0
  maxStallMs = 0
  /** 累计丢帧：按每个 <video> 自己计数的增量加（换 src 计数会清零，直接加总当前值会往回掉） */
  private droppedTotal = 0
  private droppedSeen = new WeakMap<HTMLVideoElement, number>()
  private size = { width: 0, height: 0 }
  private resetToken = 0
  readonly geo: Geo

  constructor(
    private root: HTMLElement,
    private o: ClipPlayerOptions,
  ) {
    const media = o.media ?? { width: 2560, height: 1440 }
    this.geo = {
      rect: (r) => {
        const f = coverFit(this.size, media)
        if (!r) return { left: f.x, top: f.y, width: f.width, height: f.height }
        return { left: f.x + r.x * f.scale, top: f.y + r.y * f.scale, width: r.w * f.scale, height: r.h * f.scale }
      },
    }
    this.size = { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight }
    this.bg = new BgTrack(root, this)
    this.layers.set('elaina', new LayerTrack(root, 'elaina', this, 10))
    this.layers.set('teacher', new LayerTrack(root, 'teacher', this, 20))
  }

  report(r: StartedReport) {
    if (r.prev && r.prev.stallMs > 0) {
      this.stalls++
      this.maxStallMs = Math.max(this.maxStallMs, r.prev.stallMs)
    }
    this.o.report(r)
  }

  resize(width: number, height: number) {
    this.size = { width, height }
    this.bg.relayout()
    for (const l of this.layers.values()) l.relayout()
  }

  apply(cmd: PlayerCommand) {
    if (cmd.kind === 'next') this.layers.get(cmd.segment.layer)?.setNext(cmd.segment, cmd.afterSeq)
    else if (cmd.kind === 'reset') void this.reset(cmd)
    else if (cmd.kind === 'rate') this.setRate(cmd.rate)
  }

  /** 所有层重新开始：先把要用的都加载好，再一起换上 */
  private async reset(cmd: Extract<PlayerCommand, { kind: 'reset' }>) {
    const token = ++this.resetToken
    const first = cmd.segments[0]
    if (!first) return
    const bgFrame = first.bg.mode === 'restart' && cmd.reason !== 'resume' ? 0 : cmd.bgFrame
    const [bgSlot, ...loaded] = await Promise.all([this.bg.hardSet(first.bg.src, bgFrame), ...cmd.segments.map((s) => this.layers.get(s.layer)!.load(s))])
    if (token !== this.resetToken) return
    // 换场景时背景、旧人物用 CSS 过渡淡入淡出。系统开了「减弱动态效果」时全局规则把过渡清零，新的一下子盖满，
    // 旧的却还在下面播 0.5 秒、帧全算成丢帧（Windows 12-15 复测：每次换场景多 12 帧）：这时直接切，旧的马上停
    const cssFade = reducedMotion() ? 0 : cmd.fade
    if (bgSlot) this.bg.commitHard(bgSlot, bgFrame, cssFade)
    const used = new Set(cmd.segments.map((s) => s.layer))
    for (const [id, l] of this.layers) if (!used.has(id)) l.clear(cssFade)
    cmd.segments.forEach((seg, i) => {
      const l = this.layers.get(seg.layer)!
      const r = loaded[i]!
      // 换场景时旧人物用 CSS 淡出；新的一段按自己的 fadeIn（逐帧）
      l.start({ ...seg, bg: { ...seg.bg, src: this.bg.src ?? seg.bg.src, mode: 'continue' } }, r.ok ? r.slot : null, null, cssFade)
      if (!r.ok) r.slot?.hide()
    })
  }

  setPlaying(on: boolean) {
    if (on === this.playing) return
    this.playing = on
    if (on) {
      this.bg.resume()
      for (const l of this.layers.values()) l.resume()
    } else {
      this.bg.pause()
      for (const l of this.layers.values()) l.pause()
    }
  }

  setRate(r: number) {
    this.rate = r
    this.bg.setRate(r)
    for (const l of this.layers.values()) l.setRate(r)
  }

  /** 每秒的进度（随 desktop:stats 报给主进程），顺便取走这一秒的帧数 */
  progress(): { progress: PlayerProgress; bgFps: number; overlayFps: number | null; dropped: number } {
    const layers: PlayerProgress['layers'] = []
    let overlay = 0
    let anyLayer = false
    for (const [id, l] of this.layers) {
      if (!l.cur) continue
      anyLayer = anyLayer || !!l.cur.slot
      layers.push({ layer: id, seq: l.cur.seg.seq, frame: l.cur.seg.clip === null ? this.bg.frame : l.cur.frame })
      if (id === 'elaina') overlay = l.presentedThisSecond
      l.presentedThisSecond = 0
    }
    const bgFps = this.bg.presentedThisSecond
    this.bg.presentedThisSecond = 0
    const loops = this.bg.loops.splice(0)
    for (const s of this.allSlots()) {
      const n = s.el.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0
      const before = this.droppedSeen.get(s.el) ?? 0
      this.droppedTotal += n >= before ? n - before : n
      this.droppedSeen.set(s.el, n)
    }
    const dropped = this.droppedTotal
    return {
      progress: { bg: { file: fileOf(this.bg.src), frame: this.bg.frame }, layers, stalls: this.stalls, maxStallMs: Math.round(this.maxStallMs), bgLoops: loops, rate: this.rate },
      bgFps,
      overlayFps: anyLayer ? overlay : null,
      dropped,
    }
  }

  private allSlots(): Slot[] {
    return [...this.bg.slots, ...[...this.layers.values()].flatMap((l) => l.slots)]
  }

  /** 调试：每条轨道的状态（自动验收没过时附在结果里） */
  debugState() {
    return { playing: this.playing, rate: this.rate, bg: this.bg.debug(), layers: Object.fromEntries([...this.layers].map(([id, l]) => [id, l.debug()])) }
  }

  // —— 14 号：点人物、找头顶 ——

  private pix: CanvasRenderingContext2D | null = null
  /** 读像素被拒（视频没按跨域取到）：退回按人物层的框估 */
  pixelsBlocked = false
  private canvas(w: number, h: number): CanvasRenderingContext2D | null {
    if (!this.pix) {
      const c = document.createElement('canvas')
      this.pix = c.getContext('2d', { willReadFrequently: true })
    }
    const ctx = this.pix
    if (!ctx) return null
    if (ctx.canvas.width !== w || ctx.canvas.height !== h) {
      ctx.canvas.width = w
      ctx.canvas.height = h
    }
    ctx.clearRect(0, 0, w, h)
    return ctx
  }

  /** 某一层现在画在页面上的视频（不在画面里 / 淡没了是 null） */
  private shown(layer: LayerId): { el: HTMLVideoElement; rect: DOMRect; scene: string } | null {
    const l = this.layers.get(layer)
    const slot = l?.cur?.slot
    if (!l?.cur || !slot || slot.role !== 'current') return null
    if (Number(slot.el.style.opacity || '1') < 0.3 || !slot.el.videoWidth) return null
    return { el: slot.el, rect: slot.el.getBoundingClientRect(), scene: l.cur.seg.scene }
  }

  /** 页面上 (x, y) 点到了哪一层的人物（看那几个像素透不透明）；老师在上面先看 */
  hitTest(x: number, y: number): LayerId | null {
    for (const layer of ['teacher', 'elaina'] as LayerId[]) {
      const s = this.shown(layer)
      if (!s) continue
      const { el, rect } = s
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue
      const u = (x - rect.left) / rect.width
      const v = (y - rect.top) / rect.height
      if (!this.pixelsBlocked) {
        try {
          // 点周围 7×7 个源像素：手指不用点得那么准
          const ctx = this.canvas(7, 7)
          if (ctx) {
            ctx.drawImage(el, u * el.videoWidth - 3, v * el.videoHeight - 3, 7, 7, 0, 0, 7, 7)
            const d = ctx.getImageData(0, 0, 7, 7).data
            for (let i = 3; i < d.length; i += 4) if (d[i]! > 60) return layer
            continue
          }
        } catch {
          this.pixelsBlocked = true
        }
      }
      // 读不了像素：人物层中间那块算
      if (u > 0.3 && u < 0.7 && v > 0.1 && v < 0.9) return layer
    }
    return null
  }

  private figCache = new Map<LayerId, { at: number; fig: Figure | null }>()
  /** 人物头顶在页面上的位置（气泡、「和她聊天」的提示用）；半秒算一次 */
  figure(layer: LayerId): Figure | null {
    const now = performance.now()
    const c = this.figCache.get(layer)
    if (c && now - c.at < 500) return c.fig
    const fig = this.measure(layer)
    this.figCache.set(layer, { at: now, fig })
    return fig
  }

  private measure(layer: LayerId): Figure | null {
    const s = this.shown(layer)
    if (!s) return null
    const { el, rect, scene } = s
    const fallback = { x: rect.left + rect.width / 2, top: rect.top + rect.height * 0.08, bottom: rect.top + rect.height * 0.9, scene, exact: false }
    if (this.pixelsBlocked) return fallback
    try {
      const W = 96
      const H = Math.max(1, Math.round((W * el.videoHeight) / el.videoWidth))
      const ctx = this.canvas(W, H)
      if (!ctx) return fallback
      ctx.drawImage(el, 0, 0, W, H)
      const d = ctx.getImageData(0, 0, W, H).data
      let top = -1
      let bottom = -1
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (d[(y * W + x) * 4 + 3]! > 128) {
            if (top < 0) top = y
            bottom = y
            break
          }
      if (top < 0) return null
      // 头顶那一截（往下 12% 的人物高度）里不透明像素的平均横坐标 = 头的中心
      const band = Math.max(1, Math.round((bottom - top) * 0.12))
      let sx = 0
      let n = 0
      for (let y = top; y <= Math.min(H - 1, top + band); y++)
        for (let x = 0; x < W; x++)
          if (d[(y * W + x) * 4 + 3]! > 128) {
            sx += x
            n++
          }
      const cx = n ? sx / n : W / 2
      return { x: rect.left + (cx / W) * rect.width, top: rect.top + (top / H) * rect.height, bottom: rect.top + ((bottom + 1) / H) * rect.height, scene, exact: true }
    } catch {
      this.pixelsBlocked = true
      return fallback
    }
  }

  /** 调试 / smoke：各层在页面上的位置 */
  rects(): Record<string, { left: number; top: number; width: number; height: number } | null> {
    const out: Record<string, { left: number; top: number; width: number; height: number } | null> = {}
    out.bg = this.bg.cur ? this.bg.cur.el.getBoundingClientRect().toJSON() : null
    for (const [id, l] of this.layers) out[id] = l.cur?.slot ? l.cur.slot.el.getBoundingClientRect().toJSON() : null
    return out
  }

  destroy() {
    this.resetToken++
    for (const s of this.allSlots()) {
      s.el.pause()
      s.el.removeAttribute('src')
      s.el.load()
      s.el.remove()
    }
    void this.root
  }
}
