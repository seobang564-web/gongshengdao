/**
 * 聊天工具的执行与卡片（10 号分支，T-P3-03，开题 5.4）。不另写业务逻辑，全部接到已有的服务上：
 *
 *   query_schedule        getDay（已叠加调课）+ 块 + 临时活动 + 没完成的任务                     直接执行，不出卡片
 *   add_task              TodoService.saveTask（改库 + 重排）                                    结果卡，撤销 = deleteTask
 *   update_progress       TodoService.check / finish（照发 task_done，source = chat）             结果卡，撤销 = uncheck / restoreProgress
 *   add_event             RescheduleService.propose → 不用挪就直接 confirm                        结果卡（撤销 = remove_event）/ 待确认卡
 *   report_course_change  课程名 → 上课时段 → propose(add_override)                              一律待确认卡
 *   reduce_daily          propose(reduce_daily)                                                  一律待确认卡
 *
 * 主进程里的硬检查（不靠模型自觉，SPEC-SC-5）：
 *   - 预计耗时必须能在用户最近几句话里找到（parseDurations），对不上就不写库，回 need_estimate / estimate_unclear 让模型追问；
 *   - 作业的截止必须晚于现在（deadline_past），没给截止回 need_deadline。
 * 卡片上的按钮走 action()：确认调整 / 暂不调整 / 放弃 / 撤销，改完通过 onChanged 让页面重读待办、课表。
 *
 * 这个文件不引用 electron。日志只记工具名、结果种类、耗时，不记参数、任务名、课程名。
 */
import {
  TOOL_SPECS,
  estimateMatches,
  intArg,
  isToolName,
  parseArgs,
  parseDurations,
  strArg,
  type CardAction,
  type CardActionResult,
  type CardStatus,
  type CardType,
  type ChangeScope,
  type ChatCardView,
  type ResultCardBody,
  type ToolName,
  type ToolResult,
  type ToolSpec,
} from '@shared/chat'
import { TASK_KINDS, type TaskKind } from '@shared/events'
import { outcomeText, proposalLines, slotText, type Change, type Proposal } from '@shared/reschedule'
import type { Task } from '@shared/schedule'
import { OVERRIDE_ACTIONS, addDays, isClock, isDateStr, toClock, type DayCourse, type OverrideAction, type OverrideInput } from '@shared/timetable'
import { TASK_KIND_NAMES, blockState, deadlineText, minutesText } from '@shared/todo'
import type { Db } from './db'
import { getCard, updateCard } from './db/chat'
import { getTask, listBlocks, listEvents, listTasks, toNow } from './db/schedule'
import { getDay, listCourses } from './db/timetable'
import type { RescheduleService } from './reschedule'
import type { TodoService } from './todo'

interface MiniLog {
  info(tag: string, msg: string, fields?: Record<string, unknown>): void
}

export interface ChatToolsDeps {
  db: Db
  todo: TodoService
  reschedule: RescheduleService
  clock?: () => Date
  log?: MiniLog
  /** 改了待办 / 课表：主进程里推给页面重读（ChatStreamEvent changed） */
  onChanged?: (scopes: ChangeScope[]) => void
}

/** 执行一个工具时能用的上下文 */
export interface ToolContext {
  /** 这一轮和前面几轮用户说的话（找「要多久」用），从早到晚 */
  userTexts: readonly string[]
}

/** 还没存库的卡片（那句回复存好以后由聊天服务写进 chat_card） */
export interface CardDraft {
  tool: ToolName
  type: CardType
  status: CardStatus
  body: ResultCardBody | Proposal
}

export interface ToolRun {
  name: string
  result: ToolResult
  card: CardDraft | null
  /** 改了什么（页面要重读的） */
  changed: ChangeScope[]
}

const MAX_TITLE = 40

const ask = (code: ToolResult['code'], message: string, data?: unknown): ToolResult => ({ outcome: 'ask', code, message, data })
const fail = (code: ToolResult['code'], message: string, data?: unknown): ToolResult => ({ outcome: 'error', code, message, data })
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
/** 名字比较：去空格、小写 */
const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase()
/** 课程名对不对得上：包含，或者是按顺序的缩写（「高数」→「高等数学」、「计网」→「计算机网络」） */
function nameMatches(name: string, query: string): boolean {
  const a = norm(name)
  const q = norm(query)
  if (!q) return false
  if (a.includes(q) || q.includes(a)) return true
  let i = 0
  for (const ch of a) if (ch === q[i]) i++
  return i === q.length && q.length >= 2
}

export class ChatTools {
  private readonly db: Db
  private readonly todo: TodoService
  private readonly reschedule: RescheduleService
  private readonly clock: () => Date
  private readonly log: MiniLog | undefined
  private onChanged: (scopes: ChangeScope[]) => void

  constructor(deps: ChatToolsDeps) {
    this.db = deps.db
    this.todo = deps.todo
    this.reschedule = deps.reschedule
    this.clock = deps.clock ?? (() => new Date())
    this.log = deps.log
    this.onChanged = deps.onChanged ?? (() => {})
  }

  setOnChanged(fn: (scopes: ChangeScope[]) => void): void {
    this.onChanged = fn
  }

  specs(): ToolSpec[] {
    return TOOL_SPECS
  }

  private now() {
    return toNow(this.clock())
  }

  private nowText(): string {
    const n = this.now()
    return `${n.date} ${toClock(n.minute)}`
  }

  /** 执行一个工具调用；不会抛错，出错都写进 result */
  run(name: string, rawArgs: string, ctx: ToolContext): ToolRun {
    const t0 = Date.now()
    let out: ToolRun
    const args = parseArgs(rawArgs)
    if (!isToolName(name)) out = { name, result: fail('bad_args', `没有叫 ${name} 的工具`), card: null, changed: [] }
    else if (!args) out = { name, result: fail('bad_args', '参数不是合法的 JSON 对象，请重新调用'), card: null, changed: [] }
    else {
      try {
        out = this.dispatch(name, args, ctx)
      } catch (e) {
        out = { name, result: fail('failed', `没办成：${errText(e)}`), card: null, changed: [] }
      }
    }
    this.log?.info('chat-tools', '执行工具', { tool: isToolName(name) ? name : 'unknown', outcome: out.result.outcome, code: out.result.code ?? null, ms: Date.now() - t0 })
    if (out.changed.length) this.onChanged(out.changed)
    return out
  }

  private dispatch(name: ToolName, a: Record<string, unknown>, ctx: ToolContext): ToolRun {
    switch (name) {
      case 'query_schedule':
        return { name, result: this.query(a), card: null, changed: [] }
      case 'add_task':
        return this.addTask(a, ctx)
      case 'update_progress':
        return this.progress(a, ctx)
      case 'add_event':
        return this.addEvent(a)
      case 'report_course_change':
        return this.courseChange(a)
      case 'reduce_daily':
        return this.reduce(a)
    }
  }

  // —— 查询 ——

  private query(a: Record<string, unknown>): ToolResult {
    const date = strArg(a.date) ?? this.now().date
    if (!isDateStr(date)) return fail('bad_args', 'date 要写成 YYYY-MM-DD')
    const days = Math.max(1, Math.min(7, intArg(a.days) ?? 1))
    const now = this.now()
    const to = addDays(date, days - 1)
    const tasks = listTasks(this.db, { status: 'active' })
    const title = new Map(tasks.map((t) => [t.id, t.title]))
    const blocks = listBlocks(this.db, { from: date, to })
    const events = listEvents(this.db, { from: date, to })
    const out = []
    for (let i = 0; i < days; i++) {
      const d = addDays(date, i)
      let day
      try {
        day = getDay(this.db, d)
      } catch {
        day = null
      }
      out.push({
        date: d,
        courses: day?.courses.map((c) => ({ name: c.name, start: c.start, end: c.end, periods: `${c.startPeriod}-${c.endPeriod}`, room: c.room || undefined, changed: c.override ? true : undefined })) ?? [],
        cancelled: day?.removed.map((c) => c.name) ?? [],
        blocks: blocks
          .filter((b) => b.date === d && title.has(b.taskId))
          .map((b) => ({ block_id: b.id, task_id: b.taskId, title: title.get(b.taskId), start: toClock(b.startMin), end: toClock(b.endMin), state: blockState(b, now) })),
        events: events.filter((e) => e.date === d).map((e) => ({ title: e.title, start: e.start, end: e.end })),
        term: day ? day.status : 'no_term',
      })
    }
    const risks = new Map(this.todo.lastPlan().risks.map((r) => [r.taskId, r]))
    return {
      outcome: 'ok',
      message: `查到了 ${date} 起 ${days} 天的安排`,
      data: {
        now: this.nowText(),
        days: out,
        tasks: tasks.map((t) => ({
          task_id: t.id,
          title: t.title,
          kind: t.kind,
          deadline: t.deadline ? `${t.deadline.date} ${t.deadline.time}` : undefined,
          remaining_min: t.kind === 'daily' ? undefined : t.remainingMin,
          daily_min: t.kind === 'daily' ? t.estimateMin : undefined,
          shortfall_min: (risks.get(t.id)?.shortfall ?? 0) > 0 ? risks.get(t.id)!.shortfall : undefined,
        })),
      },
    }
  }

  // —— 新增类 ——

  /** 用户说过的时长里有没有这个数；没有就让模型追问 */
  private checkStated(minutes: number | undefined, ctx: ToolContext, what: string): ToolResult | null {
    const text = ctx.userTexts.join('\n')
    const said = parseDurations(text)
    if (minutes === undefined) return ask('need_estimate', `没执行：缺少${what}。请问用户大概要多久，不要替他估。`)
    if (!said.length) return ask('need_estimate', `没执行：用户没有说过${what}，不能自己估。请先问用户「大概要多久」，等他回答后再调用。`)
    if (!estimateMatches(minutes, said, text)) {
      return ask('estimate_unclear', `没执行：${minutes} 分钟和用户说的时长对不上。请用用户说的时长；拿不准就问清楚。`)
    }
    return null
  }

  private addTask(a: Record<string, unknown>, ctx: ToolContext): ToolRun {
    const name = 'add_task' as const
    const title = strArg(a.title)
    const kind = a.kind as TaskKind
    if (!title) return { name, result: fail('bad_args', '缺少任务名'), card: null, changed: [] }
    if (title.length > MAX_TITLE) return { name, result: fail('bad_args', `任务名最多 ${MAX_TITLE} 个字，请缩短`), card: null, changed: [] }
    if (!TASK_KINDS.includes(kind)) return { name, result: fail('bad_args', 'kind 只能是 homework / daily / flexible'), card: null, changed: [] }
    const estimate = intArg(a.estimate_min)
    const bad = this.checkStated(estimate, ctx, '预计耗时')
    if (bad) return { name, result: bad, card: null, changed: [] }

    let deadline: Task['deadline'] = null
    if (kind === 'homework') {
      const date = strArg(a.deadline_date)
      const time = strArg(a.deadline_time) ?? '23:59'
      if (!date) return { name, result: ask('need_deadline', '没执行：课程作业要有截止日期。请问用户什么时候交。'), card: null, changed: [] }
      if (!isDateStr(date) || !isClock(time)) return { name, result: fail('bad_args', '截止要写成 YYYY-MM-DD 和 HH:MM'), card: null, changed: [] }
      if (`${date} ${time}` <= this.nowText()) {
        return {
          name,
          result: ask('deadline_past', `没执行：截止时间 ${date} ${time} 已经过了（现在是 ${this.nowText()}）。截止必须晚于现在，请和用户确认是哪天交。`),
          card: null,
          changed: [],
        }
      }
      deadline = { date, time }
    }
    const same = listTasks(this.db, { status: 'active' }).find((t) => norm(t.title) === norm(title) && t.kind === kind)
    if (same) {
      return {
        name,
        result: ask('failed', `没执行：已经有一个还没完成的「${same.title}」（task_id ${same.id}）。问用户是不是同一个；要改耗时或截止请他去任务列表改。`),
        card: null,
        changed: [],
      }
    }

    let task: Task
    try {
      task = this.todo.saveTask({ title, kind, estimateMin: estimate!, deadline })
    } catch (e) {
      return { name, result: fail('bad_args', `没执行：${errText(e)}`), card: null, changed: [] }
    }
    const now = this.now()
    const slots = listBlocks(this.db, { taskId: task.id })
      .filter((b) => b.status === 'planned')
      .map((b) => slotText({ date: b.date, startMin: b.startMin, endMin: b.endMin }, now.date))
    const risk = this.todo.lastPlan().risks.find((r) => r.taskId === task.id && r.shortfall > 0)
    const unplaced = this.todo.lastPlan().unplaced.find((u) => u.taskId === task.id)
    const head = `${task.title}（${TASK_KIND_NAMES[task.kind]}，${task.kind === 'daily' ? '每天 ' : '预计 '}${minutesText(task.estimateMin)}${deadline ? `，${deadlineText(deadline, now)}` : ''}）`
    const lines = [head]
    if (slots.length) lines.push(`排在：${slots.slice(0, 4).join('、')}${slots.length > 4 ? ` 等 ${slots.length} 段` : ''}`)
    else lines.push('今天之后暂时没有排进去的空档')
    if (risk) lines.push(risk.overdue ? '已经过了截止' : `截止前还差 ${minutesText(risk.shortfall)}排不进去`)
    else if (unplaced && !slots.length) lines.push(`今天放不下`)
    const message = `已添加「${task.title}」（task_id ${task.id}）。${lines.slice(1).join('；')}。`
    return {
      name,
      result: { outcome: 'ok', message, data: { task_id: task.id, slots, shortfall_min: risk?.shortfall } },
      card: { tool: name, type: 'result', status: 'done', body: { title: '已添加任务', lines, undo: { kind: 'task', taskId: task.id } } },
      changed: ['todo'],
    }
  }

  private progress(a: Record<string, unknown>, ctx: ToolContext): ToolRun {
    const name = 'update_progress' as const
    const taskId = intArg(a.task_id)
    const action = a.action
    const none = (result: ToolResult): ToolRun => ({ name, result, card: null, changed: [] })
    if (taskId === undefined) return none(fail('bad_args', '缺少 task_id；不知道就先调 query_schedule'))
    const task = getTask(this.db, taskId)
    if (!task) return none(fail('not_found', `没有 task_id ${taskId} 这个任务；先调 query_schedule 看看 id`))
    if (task.status !== 'active') return none(fail('failed', `「${task.title}」已经标记完成了，不用再记`))
    const now = this.now()

    if (action === 'segment_done') {
      const mine = listBlocks(this.db, { taskId }).filter((b) => b.status === 'planned' && b.id !== null)
      const want = intArg(a.block_id)
      let block = want !== undefined ? mine.find((b) => b.id === want) : undefined
      if (!block) {
        // 今天的段：已经开始 / 已经结束没勾的优先，其次今天最早的一段
        const today = mine.filter((b) => b.date === now.date).sort((x, y) => x.startMin - y.startMin)
        block = today.find((b) => b.startMin <= now.minute) ?? today[0]
        // 昨天以前没勾的段（等待反馈）
        if (!block) block = mine.filter((b) => b.date < now.date).sort((x, y) => (x.date === y.date ? x.startMin - y.startMin : x.date < y.date ? -1 : 1))[0]
      }
      if (!block) {
        return none(
          ask(
            'failed',
            task.kind === 'daily'
              ? `没执行：「${task.title}」今天没有排要勾的段（可能已经勾过了）。`
              : `没执行：「${task.title}」今天没有排要勾的段。问用户是整个写完了（finished），还是还剩多少分钟（remaining）。`,
          ),
        )
      }
      const r = this.todo.check(block.id!, { source: 'chat' })
      const slot = slotText({ date: block.date, startMin: block.startMin, endMin: block.endMin }, now.date)
      const lines = [`${task.title} ${slot} 这段勾掉了`]
      if (task.kind !== 'daily') lines.push(r.task.remainingMin > 0 ? `还剩 ${minutesText(r.task.remainingMin)}` : '预计的时间都做完了')
      const message = `已勾掉「${task.title}」${slot} 这一段。${r.askFinished ? '预计时间已经用完：问用户「整个写完了吗」，写完了就调 update_progress(finished)，没写完问还要多久（remaining）。' : task.kind !== 'daily' ? `还剩 ${r.task.remainingMin} 分钟。` : ''}`
      return {
        name,
        result: { outcome: 'ok', message, data: { block_id: block.id, remaining_min: r.task.remainingMin, ask_finished: r.askFinished } },
        card: { tool: name, type: 'result', status: 'done', body: { title: '记了一段进度', lines, undo: { kind: 'check', blockId: block.id! } } },
        changed: ['todo'],
      }
    }

    if (action === 'finished') {
      if (task.kind === 'daily') return none(fail('bad_args', '每日必做按天算，没有「整个写完」；做完今天的用 segment_done'))
      const before = task.remainingMin
      this.todo.finish(taskId, { done: true }, { source: 'chat' })
      return {
        name,
        result: { outcome: 'ok', message: `已把「${task.title}」标记为写完了，后面没做的段都删掉了。` },
        card: { tool: name, type: 'result', status: 'done', body: { title: '标记写完了', lines: [`${task.title} 写完了`, before > 0 ? `原来还剩 ${minutesText(before)}的安排删掉了` : '预计的时间都做完了'], undo: { kind: 'progress', taskId, remainingMin: before } } },
        changed: ['todo'],
      }
    }

    if (action === 'remaining') {
      if (task.kind === 'daily') return none(fail('bad_args', '每日必做按天算，不用记剩余'))
      const more = intArg(a.remaining_min)
      const bad = this.checkStated(more, ctx, '还要多久')
      if (bad) return none(bad)
      const before = task.remainingMin
      this.todo.finish(taskId, { done: false, moreMin: more! })
      return {
        name,
        result: { outcome: 'ok', message: `已把「${task.title}」的剩余改成 ${more} 分钟，重新排进去了。` },
        card: { tool: name, type: 'result', status: 'done', body: { title: '更新了剩余时间', lines: [`${task.title} 还剩 ${minutesText(more!)}`, `原来是 ${minutesText(before)}`], undo: { kind: 'progress', taskId, remainingMin: before } } },
        changed: ['todo'],
      }
    }
    return none(fail('bad_args', 'action 只能是 segment_done / finished / remaining'))
  }

  // —— 走 6 号确认流程的 ——

  private proposeOrFail(change: Change): Proposal | ToolResult {
    try {
      return this.reschedule.propose(change, { origin: 'chat' })
    } catch (e) {
      return fail('bad_args', `没执行：${errText(e)}`)
    }
  }

  /** 方案写成给模型的一句话（和卡片同一套文案） */
  private proposalMessage(p: Proposal): string {
    const l = proposalLines(p)
    const parts = [`${l.cause.label}：${l.cause.text}`, `原安排：${l.before.join('；')}`, `建议调整：${l.after.join('；')}`]
    if (l.notes.length) parts.push(`注意：${l.notes.join(' ')}`)
    return `出了一张待确认卡片，用户还没确认，日程还没改。${parts.join('。')}。请告诉用户方案放在下面了，请他确认。`
  }

  private addEvent(a: Record<string, unknown>): ToolRun {
    const name = 'add_event' as const
    const title = strArg(a.title)
    const date = strArg(a.date)
    const start = strArg(a.start)
    const end = strArg(a.end)
    if (!title || !date || !start || !end) return { name, result: fail('bad_args', '活动要有 title、date、start、end'), card: null, changed: [] }
    const p0 = this.proposeOrFail({ kind: 'add_event', event: { title, date, start, end } })
    if (!('id' in p0)) return { name, result: p0, card: null, changed: [] }
    let p: Proposal = p0
    if (!p.needsConfirm) {
      const r = this.reschedule.confirm(p.id)
      if (r.ok) {
        const lines = [p.cause.text, '其他安排不用动']
        for (const w of p.warnings) lines.push(w)
        return {
          name,
          result: { outcome: 'ok', message: `已加上活动「${p.cause.text}」，和别的安排不冲突，什么都不用挪。${p.warnings.join(' ')}` },
          card: { tool: name, type: 'result', status: 'done', body: { title: '已加活动', lines, undo: r.applied.eventId ? { kind: 'event', eventId: r.applied.eventId } : null } },
          changed: ['todo'],
        }
      }
      if (r.reason === 'stale') p = r.proposal
      else return { name, result: fail('failed', '没加上：方案刚好失效了，请再调用一次'), card: null, changed: [] }
    }
    return { name, result: { outcome: 'proposal', message: this.proposalMessage(p) }, card: { tool: name, type: 'proposal', status: 'pending', body: p }, changed: [] }
  }

  private courseChange(a: Record<string, unknown>): ToolRun {
    const name = 'report_course_change' as const
    const none = (result: ToolResult): ToolRun => ({ name, result, card: null, changed: [] })
    const course = strArg(a.course)
    const action = a.action as OverrideAction
    const date = strArg(a.date)
    if (!course) return none(fail('bad_args', '缺少课程名'))
    if (!OVERRIDE_ACTIONS.includes(action)) return none(fail('bad_args', 'action 只能是 cancel / move / room / makeup'))
    if (!date || !isDateStr(date)) return none(fail('bad_args', 'date 要写成 YYYY-MM-DD'))
    const newStart = intArg(a.new_start_period)
    const newEnd = intArg(a.new_end_period) ?? newStart
    const input: OverrideInput = { action, date, note: '' }

    if (action === 'makeup') {
      const hits = listCourses(this.db).filter((c) => nameMatches(c.name, course))
      const exact = hits.filter((c) => norm(c.name) === norm(course))
      const pick = exact.length === 1 ? exact : hits
      if (!pick.length) return none(ask('not_found', `课表里没有叫「${course}」的课。问用户是哪门课。`, { courses: listCourses(this.db).map((c) => c.name) }))
      if (pick.length > 1) return none(ask('ambiguous', `「${course}」对得上好几门课，问用户是哪一门。`, { candidates: pick.map((c) => c.name) }))
      if (newStart === undefined) return none(ask('bad_args', '补课要说第几节到第几节。问用户补在第几节。'))
      Object.assign(input, { courseId: pick[0].id, newStart, newEnd, newRoom: strArg(a.new_room) ?? null })
    } else {
      let day
      try {
        day = getDay(this.db, date, { withOverrides: false })
      } catch (e) {
        return none(fail('bad_args', errText(e)))
      }
      if (day.status === 'no_term') return none(fail('failed', '还没设学期，查不到那天的课。请用户先在设置里设学期。'))
      const match = (c: DayCourse) => nameMatches(c.name, course)
      let hits = day.courses.filter((c) => c.slotId !== null && match(c))
      const exact = hits.filter((c) => norm(c.name) === norm(course))
      if (exact.length) hits = exact
      const sp = intArg(a.start_period)
      if (sp !== undefined && hits.length > 1) hits = hits.filter((c) => c.startPeriod === sp)
      if (!hits.length) {
        return none(ask('not_found', `${date} 那天课表里没有「${course}」。和用户确认日期和课名。`, { courses_that_day: day.courses.map((c) => `${c.name} 第${c.startPeriod}-${c.endPeriod}节`) }))
      }
      if (hits.length > 1) {
        return none(ask('ambiguous', `${date} 有好几节对得上「${course}」，问用户是哪一节（再调用时带 start_period）。`, { candidates: hits.map((c) => `${c.name} 第${c.startPeriod}-${c.endPeriod}节 ${c.start}`) }))
      }
      input.slotId = hits[0].slotId
      if (action === 'move') {
        const newDate = strArg(a.new_date) ?? date
        if (newStart === undefined) return none(ask('bad_args', '改时间要说调到第几节。问用户调到哪天第几节。'))
        Object.assign(input, { newDate, newStart, newEnd, newRoom: strArg(a.new_room) ?? null })
      } else if (action === 'room') {
        const room = strArg(a.new_room)
        if (!room) return none(ask('bad_args', '换教室要说新教室。问用户换到哪间。'))
        input.newRoom = room
      }
    }
    const p = this.proposeOrFail({ kind: 'add_override', override: input })
    if (!('id' in p)) return none(p)
    return { name, result: { outcome: 'proposal', message: this.proposalMessage(p) }, card: { tool: name, type: 'proposal', status: 'pending', body: p }, changed: [] }
  }

  private reduce(a: Record<string, unknown>): ToolRun {
    const name = 'reduce_daily' as const
    const none = (result: ToolResult): ToolRun => ({ name, result, card: null, changed: [] })
    const taskId = intArg(a.task_id)
    const date = strArg(a.date) ?? this.now().date
    const minutes = intArg(a.minutes)
    if (taskId === undefined || minutes === undefined) return none(fail('bad_args', '要有 task_id 和 minutes；不知道 id 先调 query_schedule'))
    const task = getTask(this.db, taskId)
    if (!task) return none(fail('not_found', `没有 task_id ${taskId}；先调 query_schedule`))
    if (task.kind !== 'daily') return none(fail('bad_args', `「${task.title}」不是每日必做，不能减量`))
    const p = this.proposeOrFail({ kind: 'reduce_daily', taskId, date, minutes })
    if (!('id' in p)) return none(p)
    return { name, result: { outcome: 'proposal', message: this.proposalMessage(p) }, card: { tool: name, type: 'proposal', status: 'pending', body: p }, changed: [] }
  }

  // —— 卡片上的按钮 ——

  action(cardId: number, act: CardAction): CardActionResult {
    const card = getCard(this.db, cardId)
    if (!card) throw new Error('这张卡片已经不在了')
    const at = this.clock().getTime()
    const done = (patch: { status: CardStatus; body?: ResultCardBody | Proposal; note?: string }, scopes: ChangeScope[] = [], error?: string): CardActionResult => {
      const next = updateCard(this.db, cardId, { ...patch, at })
      this.log?.info('chat-tools', '卡片操作', { card: cardId, tool: card.tool, action: act, status: next.status })
      if (scopes.length) this.onChanged(scopes)
      return error ? { card: next, error } : { card: next }
    }
    const stay = (error: string): CardActionResult => ({ card, error })

    if (card.type === 'proposal') {
      if (act === 'undo') return stay('这张卡片不能撤销')
      if (card.status !== 'pending') return stay('这张卡片已经处理过了')
      const p = card.proposal!
      const scopes: ChangeScope[] = p.kind === 'add_override' || p.kind === 'remove_override' ? ['todo', 'timetable'] : ['todo']
      if (act === 'confirm') {
        const r = this.reschedule.confirm(p.id)
        if (r.ok) return done({ status: 'applied', body: r.proposal, note: outcomeText('applied', r.proposal) }, scopes)
        if (r.reason === 'stale') return done({ status: 'pending', body: r.proposal }, [], '安排刚刚有变化，方案已经按现在重新算了，请再看一眼。')
        return done({ status: 'expired', note: '这个方案过期了（重启过或放得太久），再跟我说一次吧。' })
      }
      if (act === 'keep') {
        const r = this.reschedule.keep(p.id)
        if (r.ok) return done({ status: 'kept', body: r.proposal, note: outcomeText('kept', r.proposal) }, scopes)
        return done({ status: 'expired', note: '这个方案过期了（重启过或放得太久），再跟我说一次吧。' })
      }
      this.reschedule.discard(p.id)
      return done({ status: 'discarded', note: outcomeText('discarded', p) })
    }

    // 结果卡：只有撤销
    if (act !== 'undo') return stay('这张卡片只能撤销')
    if (card.status !== 'done') return stay('已经撤销过了')
    const undo = card.result?.undo
    if (!undo) return stay('这张卡片不能撤销')
    try {
      switch (undo.kind) {
        case 'task': {
          if (!getTask(this.db, undo.taskId)) return done({ status: 'undone', note: '这个任务已经删掉了' })
          if (this.todo.hasDoneBlocks(undo.taskId)) return stay('已经勾过其中一段了，不能一键撤销；要删请去「今日待办 → 全部任务」。')
          this.todo.deleteTask(undo.taskId)
          return done({ status: 'undone', note: '已撤销：任务删掉了' }, ['todo'])
        }
        case 'check':
          this.todo.uncheck(undo.blockId)
          return done({ status: 'undone', note: '已撤销：这段改回没勾' }, ['todo'])
        case 'progress':
          this.todo.restoreProgress(undo.taskId, undo.remainingMin)
          return done({ status: 'undone', note: '已撤销：进度恢复成原来的' }, ['todo'])
        case 'event': {
          const p = this.reschedule.propose({ kind: 'remove_event', id: undo.eventId }, { origin: 'chat' })
          if (p.needsConfirm) {
            this.reschedule.discard(p.id)
            return stay('撤销这个活动会挪动别的安排，请到「今日待办」里删掉这个活动（会出确认卡片）。')
          }
          const r = this.reschedule.confirm(p.id)
          if (!r.ok) return stay('安排刚好有变化，请再点一次撤销。')
          return done({ status: 'undone', note: '已撤销：活动删掉了' }, ['todo'])
        }
      }
    } catch (e) {
      return stay(`撤销没成功：${errText(e)}`)
    }
  }
}

export type { ChatCardView }
