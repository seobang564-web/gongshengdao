/**
 * 一天的场景串联（14 号分支，播放器接入说明第 5、7 节）：日程状态 → 人物该在哪个场景。纯函数。
 *
 *   class  魔法教室
 *   study  木屋（从门口进、学习）；白天也进（用夜里的光照，用户 12-14 定）
 *   sleep  木屋（睡觉）
 *   wake   木屋里正睡着 / 正在起床：走完起床出门那一套；其余（冷启动除外）在岛上
 *   idle   岛上；截止风险后的「赶回去学」（rush）期间在木屋学习；木屋里正在起床的先走完
 * 场景没有视频时退回岛屿。
 *
 * 怎么过去（主进程 PlayerService 按这个设各场景的 leaving / want）：
 *   当前场景的人物先回到循环、这一圈淡出（或片段自带的淡出：B4_rush、W_desk_bed、W_hat_door），
 *   接着的空场段一开始主进程就发 reset 换场景（背景交叉淡化 12 帧），新场景第一段淡入。
 */
import type { ScheduleState } from '../events'
import { WAKE_SEQ, type CabinEntry, type CabinState, type CabinWant } from './cabin'
import type { SceneId } from './manifest'

export interface Goal {
  scene: SceneId
  /** 进木屋从哪里进 */
  entry: CabinEntry
  /** 在木屋里要干什么 */
  want: CabinWant
}

export interface FlowCtx {
  state: ScheduleState
  scene: SceneId
  cabin: CabinState | null
  /** 截止风险后赶回去学（主进程记的截止时刻还没到） */
  rush: boolean
  has: (scene: SceneId) => boolean
}

const ISLAND: Goal = { scene: 'island', entry: 'door', want: 'study' }

/** 木屋里正睡着或正在起床（离开前要走完） */
export function cabinWaking(c: CabinState | null): boolean {
  return !!c && !c.out && WAKE_SEQ.includes(c.clip ?? '')
}

export function goalOf(c: FlowCtx): Goal {
  const cabin = (want: CabinWant, entry: CabinEntry): Goal => (c.has('cabin') ? { scene: 'cabin', entry, want } : ISLAND)
  const waking = c.scene === 'cabin' && cabinWaking(c.cabin)
  switch (c.state) {
    case 'class':
      return c.has('classroom') ? { scene: 'classroom', entry: 'door', want: 'leave' } : ISLAND
    case 'sleep':
      return cabin('sleep', 'sleep')
    case 'study':
      return cabin('study', 'door')
    case 'wake':
      return waking ? cabin('wake', 'wake') : ISLAND
    case 'idle':
      if (c.rush) return cabin('study', 'door')
      return waking ? cabin('wake', 'wake') : ISLAND
  }
}

/** 冷启动（开机、进程重启）直接进的场景：起床时从木屋起床那一段开始，学习直接坐在书桌前 */
export function coldGoal(state: ScheduleState, has: (scene: SceneId) => boolean): Goal {
  if (state === 'class' && has('classroom')) return { scene: 'classroom', entry: 'door', want: 'leave' }
  if (has('cabin')) {
    if (state === 'sleep') return { scene: 'cabin', entry: 'sleep', want: 'sleep' }
    if (state === 'study') return { scene: 'cabin', entry: 'study', want: 'study' }
    if (state === 'wake') return { scene: 'cabin', entry: 'wake', want: 'wake' }
  }
  return ISLAND
}

/** 在木屋里时，按目标该给木屋状态机什么 want */
export function cabinWantFor(goal: Goal, c: CabinState): CabinWant {
  if (goal.scene === 'cabin') {
    // 睡着 / 起床中又要学习：先起床出门，再从门口进来
    if (goal.want === 'study' && cabinWaking(c)) return 'wake'
    return goal.want
  }
  return cabinWaking(c) ? 'wake' : 'leave'
}
