/**
 * 魔法教室（13 号分支，接入说明第 3 节）：两层人物各播各的。
 *   伊蕾娜层  B5_listen 一直循环，和背景同相位（进教室时一起从第 1 帧开始，之后都在背景循环边界换）
 *   老师层    T1_lecture 循环（576 帧 = 3 个背景周期），每播完 2–3 圈插一次 T2_pace（441 帧），播完回 T1
 * 教室里没有挥手 / 欢呼：上课时来的提醒、完成只出 UI 提示（14 号），人物不动。
 */
import { ENTER_FADE, type Decision, type Manifests } from './decision'
import type { LayerId, SceneManifest } from './manifest'

export interface ClassroomState {
  elaina: string | null
  teacher: string | null
  /** T1 连着播了几圈 */
  t1Loops: number
  /** 播够几圈插 T2 */
  t2After: number
  forced: string | null
}

export const LISTEN = 'B5_listen'
export const LECTURE = 'T1_lecture'
export const PACE = 'T2_pace'

const randInt = (rng: () => number, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1))

export function initialClassroom(rng: () => number): ClassroomState {
  return { elaina: null, teacher: null, t1Loops: 0, t2After: randInt(rng, 2, 3), forced: null }
}

function base(m: SceneManifest, layer: LayerId): Decision {
  return {
    scene: 'classroom',
    variant: 'classroom',
    layer,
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

/** 教室有哪几层（按清单） */
export function classroomLayers(m: SceneManifest): LayerId[] {
  return m.layers.filter((l) => Object.values(m.clips).some((c) => c.layer === l))
}

/** 进教室：背景和各层都从第 1 帧开始，人物由播放器淡入 */
export function enterClassroom(m: SceneManifest): Decision[] {
  return classroomLayers(m).map((layer) => {
    const clip = layer === 'elaina' ? LISTEN : LECTURE
    return { ...base(m, layer), clip: m.clips[clip] ? clip : null, fadeIn: ENTER_FADE, phaseLock: true, bg: { file: m.background!, mode: 'restart', fade: 0 }, why: '进教室' }
  })
}

export function decideClassroom(s: ClassroomState, layer: LayerId, manifests: Manifests): Decision {
  const m = manifests.classroom!
  if (layer === 'elaina') return { ...base(m, layer), clip: LISTEN, phaseLock: true, why: '听课（和背景同相位）' }
  if (s.forced && m.clips[s.forced]?.layer === 'teacher') return { ...base(m, layer), clip: s.forced, why: `调试：强制播 ${s.forced}` }
  if (s.teacher === LECTURE && s.t1Loops >= s.t2After && m.clips[PACE]) return { ...base(m, layer), clip: PACE, why: `T1 播了 ${s.t1Loops} 圈，插一次踱步` }
  return { ...base(m, layer), clip: LECTURE, why: '讲课' }
}

export function startedClassroom(s: ClassroomState, d: Decision, rng: () => number): ClassroomState {
  if (d.scene !== 'classroom') return s
  if (d.layer === 'elaina') return { ...s, elaina: d.clip }
  const n = { ...s, teacher: d.clip }
  if (s.forced === d.clip) n.forced = null
  if (d.clip === LECTURE) n.t1Loops = s.t1Loops + 1
  if (d.clip === PACE) {
    n.t1Loops = 0
    n.t2After = randInt(rng, 2, 3)
  }
  return n
}
