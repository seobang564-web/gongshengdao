/**
 * 木屋室内（13 号分支，木屋室内接入说明第 4、5 节）：按清单的 flow 一段接一段，两处停下来循环：
 *   B1_study  学习循环，等「学完 / 到睡觉时间」（want 变成 sleep / wake）；完成任务（task_done）在 B1 圈边界插 B6_smile，
 *             连着完成几项就排几次；书桌两个机位，只在 B1 圈边界换（背景一起换，硬切）
 *   D2_sleep  睡觉循环，和深夜背景 bg_cabin_late 同相位（一起从第 1 帧开始）；进出场各 12 帧由播放器淡入淡出；
 *             等「起床」（want = wake）：先把这一圈播完并淡出，再接 W_bed_window
 * 走完 W_hat_door（淡出）以后人物离开木屋：空场等着，主进程在空场开始时换场景（14 号）。
 * 13 号里 want 由调试面板推；14 号由主进程按 schedule_state 推：
 *   leave  不学了、要去别的场景：B1 圈边界 → A4_up，最后 12 帧播放器淡出（接入说明第 7 节的兜底）→ 主进程换场景。
 *          睡着 / 正在起床的不用 leave，用 wake 走完起床出门那一套。
 */
import { ENTER_FADE, type Decision, type Manifests } from './decision'
import { endsHidden, viewOf, type SceneManifest } from './manifest'

export const STUDY = 'B1_study'
export const SMILE = 'B6_smile'
export const SLEEP = 'D2_sleep'
export const DESK_CAMS = ['E_monitor', 'A_right34'] as const

/** 一晚的顺序（清单没有 flow 时用这个） */
export const CABIN_FLOW = ['W_door_desk', 'A4_sit', STUDY, 'A4_up', 'W_desk_bed', SLEEP, 'W_bed_window', 'G6_curtain', 'W_window_hat', 'G5_hat', 'W_hat_door']

export type CabinWant = 'study' | 'sleep' | 'wake' | 'leave'

/** 睡觉、起床出门这一段（离开木屋要走完它，不能从床上直接淡出）；W_hat_door 已经在出门了，不算 */
export const WAKE_SEQ = [SLEEP, 'W_bed_window', 'G6_curtain', 'W_window_hat', 'G5_hat']
/** 从哪里进木屋（调试面板；14 号按日程选） */
export type CabinEntry = 'door' | 'study' | 'sleep' | 'wake'

export interface CabinState {
  clip: string | null
  /** 这一段播完时人物在不在画面里（淡出了就不在） */
  hidden: boolean
  want: CabinWant
  /** 书桌机位 */
  cam: string
  /** 要换到的机位（等 B1 圈边界） */
  camNext: string | null
  /** 排着的 B6 次数 */
  smiles: number
  /** 走完了（出门） */
  out: boolean
  forced: string | null
}

export function initialCabin(want: CabinWant = 'study'): CabinState {
  return { clip: null, hidden: true, want, cam: DESK_CAMS[0], camNext: null, smiles: 0, out: false, forced: null }
}

function flowOf(m: SceneManifest): string[] {
  const f = m.flow.length ? m.flow : CABIN_FLOW.filter((n) => m.clips[n])
  return f.filter((n, i) => f.indexOf(n) === i)
}

function make(m: SceneManifest, clip: string | null, cam: string, why: string, extra: Partial<Decision> = {}): Decision {
  const c = clip ? m.clips[clip] : null
  const bgFile = c ? viewOf(c, cam).view.background : m.clips[CABIN_FLOW[0]!] ? viewOf(m.clips[CABIN_FLOW[0]!]!).view.background : 'bg_cabin_night.mp4'
  return {
    scene: 'cabin',
    variant: 'cabin',
    layer: 'elaina',
    clip,
    cam: c ? viewOf(c, cam).cam : cam,
    fadeIn: 0,
    fadeOut: 0,
    crossFrom: null,
    phaseLock: false,
    bg: { file: bgFile, mode: 'continue', fade: 0 },
    serves: null,
    why,
    ...extra,
  }
}

const ENTRY_CLIP: Record<CabinEntry, string> = { door: 'W_door_desk', study: STUDY, sleep: SLEEP, wake: 'W_bed_window' }

/** 进木屋的第一段：背景从第 1 帧开始；片段没有自带淡入的由播放器淡入 */
export function enterCabin(s: CabinState, entry: CabinEntry, manifests: Manifests): Decision {
  const m = manifests.cabin!
  const clip = m.clips[ENTRY_CLIP[entry]] ? ENTRY_CLIP[entry] : flowOf(m)[0]!
  const c = m.clips[clip]!
  const baked = c.fadeMode === 'baked' && c.fadeIn > 0
  return make(m, clip, s.cam, `进木屋（${entry}）`, {
    fadeIn: baked ? 0 : ENTER_FADE,
    phaseLock: clip === SLEEP,
    bg: { file: viewOf(c, s.cam).view.background, mode: 'restart', fade: 0 },
  })
}

export function decideCabin(s: CabinState, manifests: Manifests): Decision {
  const m = manifests.cabin!
  const flow = flowOf(m)
  if (s.forced && m.clips[s.forced]) return make(m, s.forced, s.cam, `调试：强制播 ${s.forced}`)
  if (s.out || s.clip === null) return make(m, null, 'main', '没人：空场', { phaseLock: true, bg: { file: lastBg(m, s), mode: 'continue', fade: 0 } })
  const cur = s.clip
  if (cur === STUDY || cur === SMILE) {
    const cam = s.camNext ?? s.cam
    // 连着完成几项：一圈 B1 之后播一次 B6，不连着播（接入说明第 5 节；13 号原来 B6 后面直接接 B6，14 号改的）
    if (cur === STUDY && s.smiles > 0 && m.clips[SMILE]) return make(m, SMILE, s.cam, `完成任务：星星眼（还排着 ${s.smiles} 次）`)
    if (s.want !== 'study') return next(m, flow, STUDY, s, s.want === 'leave' ? '不学了：起身离开' : '学完了：起身')
    return make(m, STUDY, cam, cam !== s.cam ? `学习（换机位 ${s.cam} → ${cam}）` : '学习')
  }
  // 刚坐下就不学了：直接起身（A4_up 从坐姿开始）
  if (cur === 'A4_sit' && s.want !== 'study') return next(m, flow, STUDY, s, s.want === 'leave' ? '刚坐下就要走：起身' : '刚坐下就该睡了：起身')
  if (cur === SLEEP) {
    if (s.want !== 'sleep') {
      if (!s.hidden) return make(m, SLEEP, 'main', '要起床了：这一圈播完淡出', { fadeOut: ENTER_FADE, phaseLock: true })
      return next(m, flow, SLEEP, s, '起床', { bg: { file: '', mode: 'continue', fade: ENTER_FADE } })
    }
    return make(m, SLEEP, 'main', '睡觉（和深夜背景同相位）', { phaseLock: true })
  }
  return next(m, flow, cur, s, '接着走')
}

/** flow 里 cur 的下一段 */
function next(m: SceneManifest, flow: string[], cur: string, s: CabinState, why: string, extra: Partial<Decision> = {}): Decision {
  const named = m.clips[cur]?.next
  const i = flow.indexOf(cur)
  const nx = named && cur !== STUDY && cur !== SMILE ? named : i >= 0 ? flow[i + 1] : undefined
  if (!nx || !m.clips[nx]) return make(m, null, 'main', '出门了：空场', { phaseLock: true, bg: { file: lastBg(m, s), mode: 'continue', fade: 0 } })
  // 走到床边以后不睡了（日程又变成学习）：空场，主进程从门口重新进
  if (nx === SLEEP && s.want !== 'sleep') return make(m, null, 'main', '不睡了：空场', { bg: { file: lastBg(m, s), mode: 'continue', fade: 0 } })
  const c = m.clips[nx]!
  const d = make(m, nx, s.cam, `${why}：${nx}`, extra)
  // 要离开木屋：A4_up 最后 12 帧由播放器淡出
  if (nx === 'A4_up' && s.want === 'leave') d.fadeOut = ENTER_FADE
  d.bg = { ...d.bg, file: viewOf(c, s.cam).view.background }
  if (nx === SLEEP) {
    // 进睡觉：背景换成深夜、从第 1 帧开始（和 D2 同相位），交叉淡化；人物由播放器淡入
    d.bg = { file: viewOf(c).view.background, mode: 'restart', fade: ENTER_FADE }
    d.fadeIn = ENTER_FADE
    d.phaseLock = true
  }
  return d
}

function lastBg(m: SceneManifest, s: CabinState): string {
  const c = s.clip ? m.clips[s.clip] : null
  return c ? viewOf(c, s.cam).view.background : viewOf(m.clips[flowOf(m).at(-1)!]!).view.background
}

export function startedCabin(s: CabinState, d: Decision, manifests: Manifests): CabinState {
  if (d.scene !== 'cabin') return s
  const m = manifests.cabin!
  // 空场：clip 留着上一段（空场用它的背景）
  if (d.clip === null) return { ...s, hidden: true, out: true }
  const c = m.clips[d.clip]
  if (!c) return s
  const n: CabinState = { ...s, clip: d.clip, hidden: endsHidden(c) || d.fadeOut > 0, out: false }
  if (s.forced === d.clip) n.forced = null
  if (d.clip === SMILE) n.smiles = Math.max(0, s.smiles - 1)
  if (d.clip === STUDY || d.clip === SMILE) {
    n.cam = d.cam
    if (n.camNext === d.cam) n.camNext = null
  }
  if (d.clip === 'W_bed_window' && s.want === 'wake') n.want = 'study'
  return n
}

/** 完成一项任务：学习中才排 B6（最多排 5 次），其余时候人物不动 */
export function cabinTaskDone(s: CabinState): CabinState {
  const studying = s.clip === STUDY || s.clip === SMILE || s.clip === 'A4_sit' || s.clip === 'W_door_desk'
  return studying && s.want === 'study' ? { ...s, smiles: Math.min(5, s.smiles + 1) } : s
}

export function cabinWant(s: CabinState, want: CabinWant): CabinState {
  return { ...s, want }
}

export function cabinCam(s: CabinState, cam: string): CabinState {
  return { ...s, camNext: cam === s.cam ? null : cam }
}
