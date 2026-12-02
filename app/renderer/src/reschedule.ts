/**
 * 页面这一头的重排确认（6 号分支，开题 4.6）：加 / 删临时活动、加 / 撤销调课、每日必做减量、标红的段重新安排，
 * 都先向主进程要「方案」（不写库）：
 *   - 什么都不用挪 → 直接确认，不打扰用户；
 *   - 要挪 → 弹三行卡片（App.vue 里的 RescheduleCard，全局只有一张），等用户点「确认调整 / 暂不调整 / 放弃」。
 * submitChange 返回用户最后的选择；做完重读待办，调课相关的再重读课表。
 */
import { ref } from 'vue'
import type { Change, ChangeKind, Proposal } from '@shared/reschedule'
import { errorText, reloadTimetable } from './timetable'
import { reloadTodo } from './todo'

/** 用户的选择：applied 已按方案生效（包括不用挪、直接生效的）；kept 暂不调整；discarded 放弃 */
export type Outcome = { result: 'applied' | 'kept' | 'discarded'; proposal: Proposal }

/** 正在等用户选的方案；有值时 App.vue 弹卡片 */
export const pending = ref<Proposal | null>(null)
/** 卡片上的提示（方案过时、出错） */
export const pendingNote = ref<string | null>(null)

/** 最近一次的结果，一句话（待办卡、调课页顶上显示，10 秒后消失） */
export const notice = ref<string | null>(null)

let settle: ((o: Outcome) => void) | null = null
let noticeTimer: number | undefined

/** 一句话说清这次怎么样了 */
export function outcomeText(o: Outcome): string {
  const p = o.proposal
  const what = p.cause.text
  const moved = p.moves.length + p.removed.length + p.added.length > 0
  const tail = moved ? '，安排已按建议调整' : ''
  if (o.result === 'discarded') {
    return { add_event: '没有加这个活动', remove_event: '活动留着没删', add_override: '没有记这条调课', remove_override: '调课留着没撤销', reduce_daily: '先不减量', resolve: '先留在原处' }[p.kind]
  }
  if (o.result === 'kept') {
    const stay = '，冲突的段留在原处（待办卡上标红）'
    return {
      add_event: `已加上「${what}」${stay}`,
      remove_event: `已取消「${what}」，其他安排没动`,
      add_override: `已记上调课：${what}${stay}`,
      remove_override: `已撤销调课：${what}${stay}`,
      reduce_daily: '先不减量',
      resolve: '先留在原处',
    }[p.kind]
  }
  return {
    add_event: `已加上「${what}」${tail}`,
    remove_event: `已取消「${what}」${tail}`,
    add_override: `已记上调课：${what}${tail}`,
    remove_override: `已撤销调课：${what}${tail}`,
    reduce_daily: '已按建议减量',
    resolve: '已重新安排',
  }[p.kind]
}

function say(o: Outcome) {
  notice.value = outcomeText(o)
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => (notice.value = null), 10_000)
}

async function refresh(kind: ChangeKind) {
  if (kind === 'add_override' || kind === 'remove_override') await reloadTimetable()
  await reloadTodo()
}

function finish(result: Outcome['result'], proposal: Proposal) {
  const done = settle
  settle = null
  pending.value = null
  pendingNote.value = null
  void refresh(proposal.kind)
  const o = { result, proposal }
  say(o)
  done?.(o)
}

/** 要方案（检查不过会抛错，表单自己显示） */
export function proposeChange(change: Change): Promise<Proposal> {
  // 走 IPC 前转成普通对象（页面上的 reactive 代理不能直接序列化）
  return window.gsd.invoke('reschedule:propose', JSON.parse(JSON.stringify(change)) as Change)
}

/** 交给用户决定：不用挪就直接生效，要挪就弹卡片，等用户选完 */
export async function present(p: Proposal): Promise<Outcome> {
  // 上一张还没选：当作放弃
  if (pending.value) await discardPending()
  if (!p.needsConfirm) {
    const r = await window.gsd.invoke('reschedule:confirm', p.id)
    if (r.ok) {
      await refresh(p.kind)
      const o: Outcome = { result: 'applied', proposal: r.proposal }
      say(o)
      return o
    }
    // 刚好有变化：交给用户看
    if (r.reason === 'stale') p = r.proposal
    else throw new Error('这个方案已经失效了，请再操作一次')
    if (!p.needsConfirm) return present(p)
  }
  return new Promise<Outcome>((resolve) => {
    settle = resolve
    pendingNote.value = null
    pending.value = p
  })
}

/** proposeChange + present */
export async function submitChange(change: Change): Promise<Outcome> {
  return present(await proposeChange(change))
}

/** 卡片上的三个按钮 */
export async function confirmPending(): Promise<void> {
  const p = pending.value
  if (!p) return
  try {
    const r = await window.gsd.invoke('reschedule:confirm', p.id)
    if (r.ok) return finish('applied', r.proposal)
    if (r.reason === 'stale') {
      pending.value = r.proposal
      pendingNote.value = '安排刚刚有变化，方案已经按现在重新算了，请再看一眼。'
      return
    }
    pendingNote.value = '这个方案已经失效了（可能重启过或放得太久），关掉后请再操作一次。'
  } catch (e) {
    pendingNote.value = errorText(e)
  }
}

export async function keepPending(): Promise<void> {
  const p = pending.value
  if (!p) return
  try {
    const r = await window.gsd.invoke('reschedule:keep', p.id)
    if (r.ok) return finish('kept', r.proposal)
    pendingNote.value = '这个方案已经失效了（可能重启过或放得太久），关掉后请再操作一次。'
  } catch (e) {
    pendingNote.value = errorText(e)
  }
}

export async function discardPending(): Promise<void> {
  const p = pending.value
  if (!p) return
  try {
    await window.gsd.invoke('reschedule:discard', p.id)
  } finally {
    finish('discarded', p)
  }
}
