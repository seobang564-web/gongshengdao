/**
 * 主进程 ⇄ 桌面页的播放器消息、调试面板看的状态、视频目录设置（13 号分支）。
 *
 * 分工：主进程持有状态机，算「下一段」；页面只管播，每换一段报一次 started（状态机只按页面实际播了什么推进），
 * 每秒随 desktop:stats 报一次播到哪（窗口重建后按它接着播）。
 */
import type { Segment } from './decision'
import type { CabinEntry, CabinWant } from './cabin'
import type { PlayerEventKind } from './island'
import type { IslandTime, LayerId, SceneId } from './manifest'
import type { ScheduleState } from '../events'

/** 主进程推给桌面页（DESKTOP_CHANNEL 的 kind: 'player'） */
export type PlayerCommand =
  /** 所有层重新开始：冷启动、窗口重建后接着播、调试面板切场景。fade > 0 时先把现在的人物淡出、背景交叉淡化 */
  | { kind: 'reset'; reason: 'start' | 'resume' | 'scene'; segments: Segment[]; bgFrame: number; fade: number }
  /** 某一层的下一段：只在 afterSeq 还是这一层正在播的那段时有效 */
  | { kind: 'next'; afterSeq: number; segment: Segment }
  /** 倍速（调试） */
  | { kind: 'rate'; rate: number }
  /** 没有视频（目录没设、清单坏了）：页面显示静帧 */
  | { kind: 'none'; reason: string }
  /** 14 号：来了事件但人物不做动作（教室里、木屋没在学习、正要离开）：桌面上出一条小提示 */
  | { kind: 'notice'; event: PlayerEventKind; title: string }

/** 一段播完时的统计（随下一段的 started 一起报） */
export interface SegmentReport {
  seq: number
  clip: string | null
  /** 实际呈现了几帧（requestVideoFrameCallback 数的） */
  presented: number
  frames: number
  /** 到了边界下一段还没准备好、停在最后一帧等的毫秒数 */
  stallMs: number
  /** 换段那一下平均每帧的间隔：上一段最后一帧呈现 → 这一段头几帧，折成每帧（正常约 41.7 ms ÷ 倍速） */
  gapMs: number | null
}

export interface StartedReport {
  layer: LayerId
  seq: number
  /** 这一刻背景播到第几帧 */
  bgFrame: number
  prev: SegmentReport | null
}

/** 背景每转一圈报一次（SPEC-DS-3：帧号连续、回绕不卡） */
export interface BgLoopReport {
  file: string
  /** 这一圈呈现的帧数（192 = 一帧没丢） */
  presented: number
  /** 第 192 帧 → 下一圈第 1 帧的间隔 */
  gapMs: number | null
  stallMs: number
}

/** 每秒的进度（放在 desktop:stats 里） */
export interface PlayerProgress {
  bg: { file: string | null; frame: number }
  layers: { layer: LayerId; seq: number; frame: number }[]
  /** 累计：等待次数、最长一次等待 */
  stalls: number
  maxStallMs: number
  /** 这一秒内背景转完的圈（一般 0 或 1 条） */
  bgLoops: BgLoopReport[]
  rate: number
}

// —— 调试面板 ——

export const INSERT_CHOICES = ['A3_stretch', 'C1a_yawn', 'C1b_water', 'C2b_feed', 'fire'] as const

export type PlayerDebugAction =
  | { kind: 'event'; event: PlayerEventKind }
  /** 强制时段；null = 跟系统时间 */
  | { kind: 'time'; time: IslandTime | null }
  | { kind: 'scene'; scene: SceneId; entry?: CabinEntry }
  /** 下一段强制播这个片段（当前场景、当前时段的清单里要有） */
  | { kind: 'clip'; clip: string }
  | { kind: 'insert'; insert: (typeof INSERT_CHOICES)[number] }
  | { kind: 'cabin'; want: CabinWant }
  | { kind: 'cam'; cam: string }
  | { kind: 'rate'; rate: number }
  | { kind: 'acceptance'; run: boolean }
  /** 14 号：强制日程状态（null = 跟日程），同时打开场景串联 */
  | { kind: 'state'; state: ScheduleState | null }
  /** 14 号：场景串联开关（调试面板切场景时自动关掉） */
  | { kind: 'flow'; on: boolean }

export interface HistoryEntry {
  at: number
  layer: LayerId
  scene: SceneId
  variant: string
  clip: string | null
  why: string
  bgFrame: number
  /** 上一段的统计 */
  prev: SegmentReport | null
}

export interface AcceptanceStep {
  id: string
  title: string
  status: 'pending' | 'running' | 'pass' | 'fail' | 'skip'
  /** 期望的片段序列 / 实际播了什么 */
  expect: string
  got: string
  detail: string
}

export interface AcceptanceView {
  running: boolean
  steps: AcceptanceStep[]
  file: string | null
}

export interface PlayerStatus {
  /** 有没有能播的视频 */
  ready: boolean
  reason: string | null
  scene: SceneId
  variant: string
  /** 岛屿：系统时间算出的时段、调试面板强制的时段 */
  autoTime: IslandTime
  forcedTime: IslandTime | null
  /** 桌面页现在播什么、下一段是什么 */
  layers: { layer: LayerId; clip: string | null; seq: number; frame: number; why: string; next: string | null; nextWhy: string }[]
  island: { node: string; events: { kind: PlayerEventKind; ageS: number }[]; restLoops: number; insertAfter: number; pending: string | null; fireLoopsLeft: number; lastInsert: string | null } | null
  cabin: { want: CabinWant; cam: string; camNext: string | null; smiles: number; out: boolean } | null
  classroom: { t1Loops: number; t2After: number } | null
  /** 当前场景能强制播的片段 */
  clips: { name: string; layer: LayerId; frames: number; loop: boolean; from: string; to: string }[]
  cams: string[]
  history: HistoryEntry[]
  stalls: number
  maxStallMs: number
  rate: number
  playing: boolean
  acceptance: AcceptanceView | null
  debug: boolean
  /** 14 号：日程状态、场景串联 */
  flow: { on: boolean; state: ScheduleState; forced: ScheduleState | null; goal: SceneId; rushLeftS: number | null }
}

// —— 视频目录（设置 → 桌面视频） ——

export const MEDIA_CONFIG_KEY = 'media.config'
export type MediaConfig = Record<SceneId, string | null>
export const DEFAULT_MEDIA_CONFIG: MediaConfig = { island: null, classroom: null, cabin: null }

export function normalizeMediaConfig(v: unknown): MediaConfig {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const pick = (k: string) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : null)
  return { island: pick('island'), classroom: pick('classroom'), cabin: pick('cabin') }
}

export interface MediaDirStatus {
  scene: SceneId
  dir: string | null
  /** 目录从哪来：设置页选的 / 环境变量 GSD_MEDIA_DIR / 默认位置 */
  source: 'setting' | 'env' | 'default' | null
  /** 读到的清单（岛屿是三个时段） */
  variants: string[]
  /** 清单引用了但目录里没有的文件 */
  missing: string[]
  problems: string[]
  ok: boolean
}

export const SCENE_TEXT: Record<SceneId, string> = { island: '岛屿', classroom: '魔法教室', cabin: '木屋室内' }

/** 岛屿时段：早 = 作息「几点开始安排」到 11:00，午 11:00–17:00，夜 17:00 到第二天开始安排（用户 12-13 定） */
export const NOON_AT = 11 * 60
export const NIGHT_AT = 17 * 60
export function islandTimeAt(minuteOfDay: number, dayStartMin: number): IslandTime {
  if (minuteOfDay >= NOON_AT && minuteOfDay < NIGHT_AT) return 'noon'
  if (minuteOfDay >= Math.min(dayStartMin, NOON_AT) && minuteOfDay < NOON_AT) return 'morning'
  return 'night'
}

/** 主窗口首页的岛屿：当前时段的背景 + A1 待机循环（不跑状态机） */
export interface HomeMedia {
  time: IslandTime
  bg: string
  width: number
  height: number
  overlay: { src: string; x: number; y: number; w: number; h: number } | null
}
