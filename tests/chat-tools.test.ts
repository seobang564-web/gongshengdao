/**
 * 聊天工具的执行与卡片（10 号分支）：6 个工具接到 TodoService / RescheduleService 上，参数硬检查，卡片按钮（确认 / 暂不调整 / 放弃 / 撤销）。
 * 内存库 + 开题 4.3 的课表（第 8 周周四）+ 假时钟。
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { ChangeScope, ResultCardBody } from '@shared/chat'
import type { Proposal } from '@shared/reschedule'
import { ChatTools, type ToolRun } from '../app/main/chat-tools'
import { addCard, addMessage } from '../app/main/db/chat'
import { getOverrides } from '../app/main/db/timetable'
import { listBlocks, listEvents, listTasks, getTask } from '../app/main/db/schedule'
import { FRI, THU, todoEnv, type TodoEnv } from './helpers/todo-env'

const NEXT_THU = '2026-10-29'

let env: TodoEnv
afterEach(() => env?.close())

function setup(clock = '15:58') {
  env = todoEnv()
  env.at(THU, clock)
  const changed: ChangeScope[][] = []
  const logs: unknown[] = []
  const tools = new ChatTools({
    db: env.db,
    todo: env.todo,
    reschedule: env.reschedule,
    clock: env.clock,
    onChanged: (s) => changed.push(s),
    log: { info: (tag, msg, fields) => logs.push({ tag, msg, fields }) },
  })
  /** 执行一个工具；userTexts 是用户最近说的话 */
  const run = (name: string, args: Record<string, unknown>, ...userTexts: string[]) => tools.run(name, JSON.stringify(args), { userTexts })
  /** 把这次的卡片存成一张真卡片（挂在一条回复上），返回卡片 id */
  const store = (r: ToolRun) => {
    const m = addMessage(env.db, { persona: 'elaina', role: 'assistant', content: 'x', at: 1 })
    return addCard(env.db, { messageId: m.id, ...r.card!, at: 1 }).id
  }
  return { tools, run, store, changed, logs }
}

const snapshot = () => JSON.stringify(['task', 'schedule_block', 'event', 'course_override', 'daily_reduction'].map((t) => env.db.all(`SELECT * FROM ${t} ORDER BY 1`)))

describe('query_schedule', () => {
  it('今天的课、阶段、任务（带 id），不出卡片、不改库', () => {
    const { run } = setup()
    env.todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 60, deadline: { date: FRI, time: '23:59' } })
    const before = snapshot()
    const r = run('query_schedule', { date: THU })
    expect(r.result.outcome).toBe('ok')
    expect(r.card).toBeNull()
    const data = r.result.data as { days: { courses: { name: string }[]; blocks: { block_id: number; task_id: number }[] }[]; tasks: { task_id: number; title: string }[] }
    expect(data.days[0].courses.map((c) => c.name)).toEqual(['高等数学', '计算机网络', '大学物理实验'])
    expect(data.tasks.map((t) => t.title)).toEqual(['实验报告'])
    expect(data.days[0].blocks.length).toBeGreaterThan(0)
    expect(snapshot()).toBe(before)
  })
  it('查一周、日期写错', () => {
    const { run } = setup()
    expect((run('query_schedule', { date: THU, days: 7 }).result.data as { days: unknown[] }).days).toHaveLength(7)
    expect(run('query_schedule', { date: '10月22日' }).result).toMatchObject({ outcome: 'error', code: 'bad_args' })
  })
})

describe('add_task：不能编耗时，截止要晚于现在（SPEC-SC-5）', () => {
  it('用户没说要多久 → need_estimate，不写库', () => {
    const { run, changed } = setup()
    const r = run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 60, deadline_date: FRI }, '帮我加个高数作业，明天交')
    expect(r.result).toMatchObject({ outcome: 'ask', code: 'need_estimate' })
    expect(r.card).toBeNull()
    expect(listTasks(env.db)).toHaveLength(0)
    expect(changed).toEqual([])
  })
  it('模型没给耗时 → need_estimate', () => {
    const { run } = setup()
    expect(run('add_task', { title: '高数作业', kind: 'homework', deadline_date: FRI }, '加个高数作业，两小时').result.code).toBe('need_estimate')
  })
  it('耗时和用户说的对不上 → estimate_unclear', () => {
    const { run } = setup()
    expect(run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 60, deadline_date: FRI }, '加个高数作业，两小时，明天交').result.code).toBe('estimate_unclear')
    expect(listTasks(env.db)).toHaveLength(0)
  })
  it('追问以后用户只答了时长：前一句的也算', () => {
    const { run } = setup()
    const r = run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 120, deadline_date: FRI }, '帮我加个高数作业，明天交', '两个小时吧')
    expect(r.result.outcome).toBe('ok')
  })
  it('作业没截止 → need_deadline；截止已经过了 → deadline_past', () => {
    const { run } = setup()
    expect(run('add_task', { title: '报告', kind: 'homework', estimate_min: 60 }, '一个小时').result.code).toBe('need_deadline')
    const past = run('add_task', { title: '报告', kind: 'homework', estimate_min: 60, deadline_date: THU, deadline_time: '15:00' }, '一个小时')
    expect(past.result).toMatchObject({ outcome: 'ask', code: 'deadline_past' })
    expect(past.result.message).toContain('2026-10-22 15:58')
    expect(listTasks(env.db)).toHaveLength(0)
  })
  it('执行：存任务、重排、出结果卡片（排在哪）、通知页面；同名的不重复加', () => {
    const { run, changed } = setup()
    const r = run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 120, deadline_date: FRI }, '加个高数作业，明天交，大概两个小时')
    expect(r.result.outcome).toBe('ok')
    const [t] = listTasks(env.db)
    expect(t).toMatchObject({ title: '高数作业', estimateMin: 120, deadline: { date: FRI, time: '23:59' } })
    expect(listBlocks(env.db, { taskId: t.id }).length).toBeGreaterThan(0)
    expect(r.card).toMatchObject({ tool: 'add_task', type: 'result', status: 'done' })
    const body = r.card!.body as ResultCardBody
    expect(body.lines[0]).toContain('高数作业（课程作业，预计 2 小时，明天 23:59 截止）')
    expect(body.lines[1]).toMatch(/^排在：/)
    expect(body.undo).toEqual({ kind: 'task', taskId: t.id })
    expect(changed).toEqual([['todo']])
    expect(r.result.message).toContain(`task_id ${t.id}`)
    const again = run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 120, deadline_date: FRI }, '两个小时')
    expect(again.result.outcome).toBe('ask')
    expect(listTasks(env.db)).toHaveLength(1)
  })
  it('每日必做：每天几分钟', () => {
    const { run } = setup()
    const r = run('add_task', { title: '背单词', kind: 'daily', estimate_min: 30 }, '以后每天背单词半小时')
    expect(r.result.outcome).toBe('ok')
    expect(listTasks(env.db)[0]).toMatchObject({ kind: 'daily', estimateMin: 30, deadline: null })
  })
  it('撤销：任务删掉；勾过一段的不让撤', () => {
    const { run, store, tools } = setup()
    const r = run('add_task', { title: '高数作业', kind: 'homework', estimate_min: 120, deadline_date: FRI }, '两个小时')
    const id = store(r)
    const u = tools.action(id, 'undo')
    expect(u.error).toBeUndefined()
    expect(u.card).toMatchObject({ status: 'undone', note: '已撤销：任务删掉了' })
    expect(listTasks(env.db)).toHaveLength(0)
    expect(tools.action(id, 'undo').error).toBe('已经撤销过了')

    const r2 = run('add_task', { title: '英语作文', kind: 'homework', estimate_min: 40, deadline_date: FRI }, '40 分钟')
    const id2 = store(r2)
    const t = listTasks(env.db)[0]
    env.todo.check(listBlocks(env.db, { taskId: t.id })[0].id!)
    expect(tools.action(id2, 'undo').error).toContain('已经勾过其中一段')
    expect(getTask(env.db, t.id)).toBeDefined()
  })
})

describe('update_progress：照发 task_done（source = chat）', () => {
  function withTask() {
    const s = setup()
    const t = env.todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 120, deadline: { date: FRI, time: '23:59' } })
    const first = listBlocks(env.db, { taskId: t.id })[0]
    return { ...s, t, first }
  }
  it('做完一段：默认勾今天已经开始的那段；撤销 = 改回没勾', () => {
    const { run, store, tools, t, first } = withTask()
    // 拨到第一段开始后 5 分钟
    env.at(first.date, `${String(Math.floor((first.startMin + 5) / 60)).padStart(2, '0')}:${String((first.startMin + 5) % 60).padStart(2, '0')}`)
    const r = run('update_progress', { task_id: t.id, action: 'segment_done' })
    expect(r.result.outcome).toBe('ok')
    expect(env.db.get<{ status: string }>('SELECT status FROM schedule_block WHERE id = ?', first.id)!.status).toBe('done')
    expect(env.events.filter((e) => e.type === 'task_done')).toEqual([expect.objectContaining({ taskId: t.id, source: 'chat' })])
    const id = store(r)
    expect(tools.action(id, 'undo').card.status).toBe('undone')
    expect(env.db.get<{ status: string }>('SELECT status FROM schedule_block WHERE id = ?', first.id)!.status).toBe('planned')
    expect(getTask(env.db, t.id)!.remainingMin).toBe(120)
    // 撤销不发事件
    expect(env.events.filter((e) => e.type === 'task_done')).toHaveLength(1)
  })
  it('整个写完了：任务完成、发 task_done；撤销恢复原来的剩余', () => {
    const { run, store, tools, t } = withTask()
    const r = run('update_progress', { task_id: t.id, action: 'finished' })
    expect(r.result.outcome).toBe('ok')
    expect(getTask(env.db, t.id)).toMatchObject({ status: 'done', remainingMin: 0 })
    expect(env.events.filter((e) => e.type === 'task_done')).toEqual([expect.objectContaining({ source: 'chat' })])
    tools.action(store(r), 'undo')
    expect(getTask(env.db, t.id)).toMatchObject({ status: 'active', remainingMin: 120 })
    expect(listBlocks(env.db, { taskId: t.id }).length).toBeGreaterThan(0)
  })
  it('还剩多少：要用户说过的时长', () => {
    const { run, t } = withTask()
    expect(run('update_progress', { task_id: t.id, action: 'remaining', remaining_min: 30 }, '还没写完').result.code).toBe('need_estimate')
    const r = run('update_progress', { task_id: t.id, action: 'remaining', remaining_min: 30 }, '还剩半小时')
    expect(r.result.outcome).toBe('ok')
    expect(getTask(env.db, t.id)!.remainingMin).toBe(30)
  })
  it('id 不对、动作不对、已经完成的', () => {
    const { run, t } = withTask()
    expect(run('update_progress', { task_id: 999, action: 'finished' }).result.code).toBe('not_found')
    expect(run('update_progress', { task_id: t.id, action: 'done' }).result.code).toBe('bad_args')
    run('update_progress', { task_id: t.id, action: 'finished' })
    expect(run('update_progress', { task_id: t.id, action: 'finished' }).result.outcome).toBe('error')
  })
})

describe('add_event：不冲突直接生效，冲突出待确认卡片', () => {
  it('不冲突：直接加上、结果卡片；撤销删掉活动', () => {
    const { run, store, tools, changed } = setup()
    const r = run('add_event', { title: '社团例会', date: FRI, start: '12:10', end: '12:40' })
    expect(r.result.outcome).toBe('ok')
    expect(listEvents(env.db)).toHaveLength(1)
    expect(r.card).toMatchObject({ type: 'result', status: 'done', body: { title: '已加活动' } })
    expect(changed).toEqual([['todo']])
    const u = tools.action(store(r), 'undo')
    expect(u.card.status).toBe('undone')
    expect(listEvents(env.db)).toHaveLength(0)
  })
  it('冲突：只出卡片，确认前库不变；确认调整后才写，通知页面', () => {
    const { run, store, tools, changed } = setup()
    const t = env.todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 120, deadline: { date: FRI, time: '23:59' } })
    const b = listBlocks(env.db, { taskId: t.id }).find((x) => x.date === THU)!
    const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    const before = snapshot()
    const r = run('add_event', { title: '班会', date: THU, start: clock(b.startMin), end: clock(Math.min(b.endMin, b.startMin + 30)) })
    expect(r.result.outcome).toBe('proposal')
    expect(r.result.message).toContain('用户还没确认')
    expect(r.card).toMatchObject({ type: 'proposal', status: 'pending' })
    expect(snapshot()).toBe(before)
    expect(changed).toEqual([])
    const c = tools.action(store(r), 'confirm')
    expect(c.card.status).toBe('applied')
    expect(c.card.note).toContain('已加上「')
    expect(listEvents(env.db)).toHaveLength(1)
    expect(changed).toEqual([['todo']])
  })
  it('暂不调整、放弃；处理过的再点没用', () => {
    const { run, store, tools } = setup()
    const t = env.todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 120, deadline: { date: FRI, time: '23:59' } })
    const b = listBlocks(env.db, { taskId: t.id }).find((x) => x.date === THU)!
    const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    const args = { title: '班会', date: THU, start: hh(b.startMin), end: hh(b.startMin + 20) }
    const d = store(run('add_event', { ...args, title: '讲座' }))
    expect(tools.action(d, 'discard').card).toMatchObject({ status: 'discarded', note: '没有加这个活动' })
    expect(listEvents(env.db)).toHaveLength(0)
    const k = store(run('add_event', args))
    expect(tools.action(k, 'keep').card.status).toBe('kept')
    expect(listEvents(env.db)).toHaveLength(1)
    expect(tools.action(k, 'confirm').error).toBe('这张卡片已经处理过了')
  })
  it('方案过期 → expired', () => {
    const { run, store, tools } = setup()
    const t = env.todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 120, deadline: { date: FRI, time: '23:59' } })
    const b = listBlocks(env.db, { taskId: t.id }).find((x) => x.date === THU)!
    const hh = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
    const r = run('add_event', { title: '班会', date: THU, start: hh(b.startMin), end: hh(b.startMin + 20) })
    env.reschedule.discard((r.card!.body as Proposal).id)
    expect(tools.action(store(r), 'confirm').card.status).toBe('expired')
  })
  it('时间写错、已经结束', () => {
    const { run } = setup()
    expect(run('add_event', { title: '班会', date: THU, start: '20:00', end: '19:00' }).result.outcome).toBe('error')
    expect(run('add_event', { title: '班会', date: THU, start: '08:00', end: '09:00' }).result.message).toContain('已经结束')
    expect(run('add_event', { title: '班会' }).result.code).toBe('bad_args')
  })
})

describe('report_course_change：一律待确认卡片', () => {
  it('停课：「高数」对上「高等数学」，出卡片不改库；确认后记上调课、通知页面重读课表', () => {
    const { run, store, tools, changed } = setup()
    const before = snapshot()
    const r = run('report_course_change', { course: '高数', action: 'cancel', date: NEXT_THU })
    expect(r.result.outcome).toBe('proposal')
    expect(r.card).toMatchObject({ tool: 'report_course_change', type: 'proposal', status: 'pending' })
    expect(snapshot()).toBe(before)
    const c = tools.action(store(r), 'confirm')
    expect(c.card.status).toBe('applied')
    expect(getOverrides(env.db)).toEqual([expect.objectContaining({ action: 'cancel', date: NEXT_THU, origin: 'chat' })])
    expect(changed).toEqual([['todo', 'timetable']])
  })
  it('改时间、换教室、补课', () => {
    const { run } = setup()
    expect(run('report_course_change', { course: '计网', action: 'move', date: '2026-11-05', new_date: '2026-11-06', new_start_period: 7, new_end_period: 8 }).result.outcome).toBe('proposal')
    expect(run('report_course_change', { course: '物理实验', action: 'room', date: '2026-11-05', new_room: '实验楼305' }).result.outcome).toBe('proposal')
    expect(run('report_course_change', { course: '高等数学', action: 'makeup', date: '2026-10-31', new_start_period: 1, new_end_period: 2 }).result.outcome).toBe('proposal')
  })
  it('那天没有这门课、信息不够 → 让模型问', () => {
    const { run } = setup()
    const r = run('report_course_change', { course: '线性代数', action: 'cancel', date: NEXT_THU })
    expect(r.result).toMatchObject({ outcome: 'ask', code: 'not_found' })
    expect(r.result.data).toMatchObject({ courses_that_day: expect.arrayContaining([expect.stringContaining('高等数学')]) })
    expect(run('report_course_change', { course: '高数', action: 'move', date: NEXT_THU }).result.outcome).toBe('ask')
    expect(run('report_course_change', { course: '高数', action: 'room', date: NEXT_THU }).result.outcome).toBe('ask')
    expect(run('report_course_change', { course: '高数', action: 'cancel', date: FRI }).result.code).toBe('not_found')
  })
  it('一天里同名的课有两节 → ambiguous；带 start_period 就能定', () => {
    const { run } = setup()
    env.db.run("INSERT INTO course_slot (course_id, weekday, start_period, end_period, weeks, weeks_text, room) SELECT id, 4, 7, 8, weeks, weeks_text, room FROM course_slot WHERE course_id = (SELECT id FROM course WHERE name = '高等数学')")
    expect(run('report_course_change', { course: '高数', action: 'cancel', date: NEXT_THU }).result.code).toBe('ambiguous')
    expect(run('report_course_change', { course: '高数', action: 'cancel', date: NEXT_THU, start_period: 7 }).result.outcome).toBe('proposal')
  })
})

describe('reduce_daily：一律待确认卡片', () => {
  it('减量方案；同意后写 daily_reduction；不是每日必做的不行', () => {
    const { run, store, tools } = setup('07:30')
    const d = env.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 30 })
    const r = run('reduce_daily', { task_id: d.id, date: THU, minutes: 15 })
    expect(r.result.outcome).toBe('proposal')
    expect(env.db.all('SELECT * FROM daily_reduction')).toHaveLength(0)
    tools.action(store(r), 'confirm')
    expect(env.db.all('SELECT * FROM daily_reduction')).toHaveLength(1)
    const h = env.todo.saveTask({ title: '报告', kind: 'homework', estimateMin: 60, deadline: { date: FRI, time: '23:59' } })
    expect(run('reduce_daily', { task_id: h.id, date: THU, minutes: 15 }).result.code).toBe('bad_args')
  })
})

describe('其他', () => {
  it('不认识的工具、坏参数不抛错', () => {
    const { tools } = setup()
    expect(tools.run('delete_everything', '{}', { userTexts: [] }).result).toMatchObject({ outcome: 'error', code: 'bad_args' })
    expect(tools.run('add_task', '{not json', { userTexts: [] }).result).toMatchObject({ outcome: 'error', code: 'bad_args' })
  })
  it('日志只有工具名、结果、耗时：不记任务名、课程名、参数', () => {
    const { run, store, tools, logs } = setup()
    const r = run('add_task', { title: '秘密暗号作业甲乙丙', kind: 'homework', estimate_min: 120, deadline_date: FRI }, '两个小时')
    run('report_course_change', { course: '高等数学', action: 'cancel', date: NEXT_THU })
    tools.action(store(r), 'undo')
    const text = JSON.stringify(logs)
    expect(text).not.toContain('秘密暗号')
    expect(text).not.toContain('高等数学')
    expect(logs).toContainEqual({ tag: 'chat-tools', msg: '执行工具', fields: expect.objectContaining({ tool: 'add_task', outcome: 'ok' }) })
  })
})
