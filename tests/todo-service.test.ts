/**
 * 今日待办的主进程逻辑（5 号分支，T-P1-06）：录入 / 修改 / 删除 / 勾选后重排，勾选扣时、
 * 最后一段问「整个写完了吗」、「还有剩余」回队列、等待反馈、没做、撤销勾选、完成事件、减量要同意才生效、作息改了重排、跨天重排。
 * 用开题 4.3 / 4.5 的例子：第 8 周周四 15:58 录入「实验报告，明天 18 点前交，120 分钟，可分段」。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { isAppEvent, type TaskDoneEvent } from '@shared/events'
import { blockState } from '@shared/todo'
import { getTask, listBlocks, listReductions, saveTask } from '../app/main/db/schedule'
import { writeEvidence } from './helpers/evidence'
import { FRI, THU, todayLines, todoEnv, type TodoEnv } from './helpers/todo-env'

const envs: TodoEnv[] = []
function env(opts?: { timetable?: boolean }) {
  const e = todoEnv(opts)
  envs.push(e)
  return e
}
afterEach(() => {
  for (const e of envs.splice(0)) e.close()
})

/** 开题 4.5：15:58 录入实验报告 */
function report(e: TodoEnv) {
  e.at(THU, '15:58')
  return e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120, splittable: true })
}
const doneEvents = (e: TodoEnv) => e.events.filter((x): x is TaskDoneEvent => x.type === 'task_done')

describe('录入后自动重排（开题 4.5）', () => {
  it('实验报告排成 16:10–17:10、19:30–20:30 两段，卡片底部标「明天 18:00 截止」', () => {
    const e = env()
    const t = report(e)
    expect(t.remainingMin).toBe(120)
    expect(todayLines(e)).toEqual(['16:10–17:10 实验报告 1/2 planned', '19:30–20:30 实验报告 2/2 planned'])
    const view = e.todo.today()
    expect(view.deadlines).toEqual([{ taskId: t.id, title: '实验报告', deadline: { date: FRI, time: '18:00' } }])
    expect(view.risks).toEqual([])
  })

  it('截止已经过了的作业不让录', () => {
    const e = env()
    e.at(THU, '15:58')
    expect(() => e.todo.saveTask({ title: '旧作业', kind: 'homework', deadline: { date: THU, time: '15:00' }, estimateMin: 30 })).toThrow('截止时间已经过了')
  })

  it('没填的取默认值：作业可分段、单段 30–60', () => {
    const e = env()
    const t = e.todo.saveTask({ title: '作业', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 90 })
    expect([t.splittable, t.minSeg, t.maxSeg]).toEqual([true, 30, 60])
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    expect(d.splittable).toBe(false)
  })
})

describe('勾选扣剩余耗时，发完成事件', () => {
  it('勾第 1 段：剩余 120 → 60，发一条 task_done（source = card），不问写完了吗', () => {
    const e = env()
    const t = report(e)
    const [first] = e.todo.today().blocks
    e.at(THU, '17:12')
    const r = e.todo.check(first.id)
    expect(r.askFinished).toBe(false)
    expect(r.task.remainingMin).toBe(60)
    expect(getTask(e.db, t.id)!.remainingMin).toBe(60)
    const ev = doneEvents(e)
    expect(ev).toHaveLength(1)
    expect(isAppEvent(ev[0])).toBe(true)
    expect(ev[0]).toMatchObject({ type: 'task_done', taskId: t.id, title: '实验报告', source: 'card', at: new Date(`${THU}T17:12:00`).getTime() })
    // 第 2 段还在原地，第 1 段勾掉了
    expect(todayLines(e)).toEqual(['16:10–17:10 实验报告 1/2 done', '19:30–20:30 实验报告 2/2 planned'])
  })

  it('同一段勾两次：不重复扣、不重复发事件', () => {
    const e = env()
    report(e)
    const [first] = e.todo.today().blocks
    e.at(THU, '17:12')
    e.todo.check(first.id)
    e.todo.check(first.id)
    expect(doneEvents(e)).toHaveLength(1)
    expect(e.todo.tasks()[0].task.remainingMin).toBe(60)
  })

  it('提前勾掉还没开始的段也算做完，扣时', () => {
    const e = env()
    report(e)
    const [, second] = e.todo.today().blocks
    e.at(THU, '16:00')
    expect(e.todo.check(second.id).task.remainingMin).toBe(60)
  })

  it('每日必做勾掉不扣剩余、不问写完了吗，但照样发 task_done', () => {
    const e = env()
    e.at(THU, '07:00')
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    expect(todayLines(e)).toEqual(['07:10–07:35 背单词 1/1 planned'])
    e.at(THU, '07:36')
    const r = e.todo.check(e.todo.today().blocks[0].id)
    expect(r.askFinished).toBe(false)
    expect(r.task.remainingMin).toBe(d.remainingMin)
    expect(r.task.status).toBe('active')
    expect(doneEvents(e).map((x) => x.taskId)).toEqual([d.id])
  })
})

describe('最后一段：整个写完了吗（开题 4.7）', () => {
  function bothChecked(e: TodoEnv) {
    const t = report(e)
    const [a, b] = e.todo.today().blocks
    e.at(THU, '17:12')
    e.todo.check(a.id)
    e.at(THU, '20:31')
    return { t, r: e.todo.check(b.id) }
  }

  it('剩余扣到 0 → askFinished；没回答之前任务停在「待确认」，卡片上能看到', () => {
    const e = env()
    const { t, r } = bothChecked(e)
    expect(r.askFinished).toBe(true)
    expect(r.task).toMatchObject({ remainingMin: 0, status: 'active' })
    expect(e.todo.today().confirm).toEqual([{ taskId: t.id, title: '实验报告', kind: 'homework' }])
    expect(e.todo.tasks().find((s) => s.task.id === t.id)!.confirm).toBe(true)
  })

  it('写完了 → 任务完成，不再排，不重复发完成事件', () => {
    const e = env()
    const { t } = bothChecked(e)
    const done = e.todo.finish(t.id, { done: true })
    expect(done.status).toBe('done')
    expect(doneEvents(e)).toHaveLength(2) // 两段各一次，「写完了」不再发
    expect(e.todo.today().confirm).toEqual([])
    expect(listBlocks(e.db, { taskId: t.id }).every((b) => b.status === 'done')).toBe(true)
  })

  it('还有剩余 40 分钟 → 回到排程队列，新排的段都在现在之后，之前勾掉的两段不动', () => {
    const e = env()
    const { t } = bothChecked(e)
    const before = listBlocks(e.db, { taskId: t.id }).filter((b) => b.status === 'done')
    const back = e.todo.finish(t.id, { done: false, moreMin: 40 })
    expect(back).toMatchObject({ remainingMin: 40, status: 'active' })
    const blocks = listBlocks(e.db, { taskId: t.id })
    expect(blocks.filter((b) => b.status === 'done')).toEqual(before)
    const fresh = blocks.filter((b) => b.status === 'planned')
    expect(fresh.reduce((n, b) => n + b.endMin - b.startMin, 0)).toBe(40)
    for (const b of fresh) expect(b.date > THU || b.startMin >= 20 * 60 + 31).toBe(true)
    expect(e.todo.today().confirm).toEqual([])
  })

  it('还要多久不合法时不改', () => {
    const e = env()
    const { t } = bothChecked(e)
    expect(() => e.todo.finish(t.id, { done: false, moreMin: 0 })).toThrow()
    expect(getTask(e.db, t.id)!.remainingMin).toBe(0)
  })

  it('任务列表里提前「标记完成」：剩余没扣完也算完成一项，发一次 task_done，没勾的段删掉', () => {
    const e = env()
    const t = report(e)
    e.at(THU, '16:00')
    e.todo.finish(t.id, { done: true })
    expect(getTask(e.db, t.id)!.status).toBe('done')
    expect(listBlocks(e.db, { taskId: t.id })).toEqual([])
    expect(doneEvents(e)).toHaveLength(1)
  })
})

describe('等待反馈：不推断做完，也不顺延（开题 4.7）', () => {
  it('第 1 段过了 17:10 没勾 → 等待反馈；重排后它还在原地，剩余不扣，也不重复排', () => {
    const e = env()
    const t = report(e)
    const [first] = e.todo.today().blocks
    e.at(THU, '17:20')
    const view = e.todo.today().blocks
    expect(blockState(view[0], { date: THU, minute: 17 * 60 + 20 })).toBe('awaiting')
    // 录一个别的任务触发重排
    e.todo.saveTask({ title: '考研复习', kind: 'flexible', estimateMin: 60 })
    const mine = listBlocks(e.db, { taskId: t.id })
    expect(mine.find((b) => b.id === first.id)).toMatchObject({ startMin: 16 * 60 + 10, endMin: 17 * 60 + 10, status: 'planned' })
    expect(getTask(e.db, t.id)!.remainingMin).toBe(120)
    // 等待反馈的 60 分钟算已安排：其余还没开始的段一共只排 60
    expect(mine.filter((b) => b.id !== first.id).reduce((n, b) => n + b.endMin - b.startMin, 0)).toBe(60)
  })

  it('点「没做」：这一段删掉，60 分钟回到排程队列', () => {
    const e = env()
    const t = report(e)
    const [first] = e.todo.today().blocks
    e.at(THU, '17:20')
    e.todo.skip(first.id)
    const mine = listBlocks(e.db, { taskId: t.id })
    // （SQLite 会复用删掉的 id，所以按时间查）
    expect(mine.find((b) => b.date === THU && b.startMin === first.startMin)).toBeUndefined()
    const planned = mine.reduce((n, b) => n + b.endMin - b.startMin, 0)
    const risk = e.todo.today().risks.find((r) => r.taskId === t.id)?.shortfall ?? 0
    expect(planned + risk).toBe(120)
    expect(doneEvents(e)).toHaveLength(0)
  })

  it('等待反馈的段也能直接勾：扣时', () => {
    const e = env()
    report(e)
    const [first] = e.todo.today().blocks
    e.at(THU, '18:00')
    expect(e.todo.check(first.id).task.remainingMin).toBe(60)
  })
})

describe('撤销勾选', () => {
  it('剩余加回来，任务回到进行中，不发事件', () => {
    const e = env()
    const t = report(e)
    const [a, b] = e.todo.today().blocks
    e.at(THU, '20:31')
    e.todo.check(a.id)
    e.todo.check(b.id)
    e.todo.finish(t.id, { done: true })
    const before = e.events.length
    e.todo.uncheck(b.id)
    expect(getTask(e.db, t.id)).toMatchObject({ remainingMin: 60, status: 'active' })
    expect(listBlocks(e.db, { taskId: t.id }).find((x) => x.id === b.id)!.status).toBe('planned')
    expect(e.events.length).toBe(before)
  })
})

describe('修改、删除只动当前时刻之后', () => {
  it('已勾选和已经开始的段在录入、修改、删除别的任务后都不变', () => {
    const e = env()
    const t = report(e)
    const [a] = e.todo.today().blocks
    e.at(THU, '17:12')
    e.todo.check(a.id)
    e.at(THU, '19:40') // 第 2 段 19:30 已经开始
    const kept = listBlocks(e.db, { taskId: t.id })
    const other = e.todo.saveTask({ title: '考研复习', kind: 'flexible', estimateMin: 90 })
    e.todo.saveTask({ ...other, title: '考研复习（改）', estimateMin: 30, deadline: null })
    e.todo.deleteTask(other.id)
    expect(listBlocks(e.db, { taskId: t.id })).toEqual(kept)
  })

  it('改预计耗时后重排；删除任务后它的段都没了', () => {
    const e = env()
    const t = report(e)
    e.todo.saveTask({ id: t.id, title: '实验报告', kind: 'homework', deadline: t.deadline, estimateMin: 60, remainingMin: 60 })
    expect(todayLines(e)).toEqual(['16:10–17:10 实验报告 1/1 planned'])
    e.todo.deleteTask(t.id)
    expect(e.todo.today().blocks).toEqual([])
    expect(listBlocks(e.db)).toEqual([])
  })

  it('改了作息设置后重排：不再安排的时刻提前到 19:00，晚上那段排不进去，出现截止风险', () => {
    const e = env()
    const t = report(e)
    e.todo.setConfig({ dayEnd: '19:00' })
    // 今天只剩 16:10–17:10；明天 18:00 前的空闲接着排
    const today = todayLines(e)
    expect(today).toEqual(['16:10–17:10 实验报告 1/2 planned'])
    expect(listBlocks(e.db, { taskId: t.id }).some((b) => b.date === FRI)).toBe(true)
    // 改回去，晚上又排回来
    e.todo.setConfig({ dayEnd: '23:00' })
    expect(todayLines(e)).toEqual(['16:10–17:10 实验报告 1/2 planned', '19:30–20:30 实验报告 2/2 planned'])
  })

  it('加一个作息固定项占掉 19:30–21:00 → 第 2 段挪到后面', () => {
    const e = env()
    report(e)
    const r = e.todo.saveRoutine({ name: '社团活动', start: '19:30', end: '21:00' })
    expect(todayLines(e)).toEqual(['16:10–17:10 实验报告 1/2 planned', '21:10–22:10 实验报告 2/2 planned'])
    e.todo.deleteRoutine(r.id)
    expect(todayLines(e)[1]).toBe('19:30–20:30 实验报告 2/2 planned')
  })
})

describe('放不下的和每日必做减量：同意才生效', () => {
  it('作业占满了空闲，背单词放不下 → 卡片上有放不下和减量建议；同意后写 daily_reduction、建议消失', () => {
    const e = env()
    e.at(THU, '15:58')
    e.todo.setConfig({ dayEnd: '17:30' }) // 今天只剩 16:10–17:30
    e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: THU, time: '17:40' }, estimateMin: 80, maxSeg: 80 })
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    const view = e.todo.today()
    expect(view.unplaced).toEqual([expect.objectContaining({ taskId: d.id, title: '背单词', minutes: 25, date: THU })])
    expect(view.suggestions).toEqual([{ taskId: d.id, title: '背单词', kind: 'daily', date: THU, from: 25, to: 0 }])
    // 建议不会自己生效
    expect(listReductions(e.db)).toEqual([])
    e.todo.acceptReduction({ taskId: d.id, date: THU, minutes: 0 })
    expect(listReductions(e.db)).toEqual([{ taskId: d.id, date: THU, minutes: 0 }])
    const after = e.todo.today()
    expect(after.suggestions).toEqual([])
    expect(after.unplaced).toEqual([])
    expect(after.reductions).toEqual([{ taskId: d.id, title: '背单词', kind: 'daily', date: THU, minutes: 0 }])
  })

  it('不能给昨天减量', () => {
    const e = env()
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    expect(() => e.todo.acceptReduction({ taskId: d.id, date: '2026-10-21', minutes: 10 })).toThrow()
  })
})

describe('跨天重排', () => {
  it('只有每日必做时排程只到今天；拨到第二天 tick() 一次，第二天的背单词就排上了', () => {
    const e = env({ timetable: false })
    e.at(THU, '07:00')
    const d = e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    expect(listBlocks(e.db, { taskId: d.id }).map((b) => b.date)).toEqual([THU])
    expect(e.todo.tick()).toBe(false)
    e.at(FRI, '06:30')
    expect(e.todo.tick()).toBe(true)
    expect(listBlocks(e.db, { taskId: d.id }).map((b) => b.date)).toEqual([THU, FRI])
    expect(e.todo.today().date).toBe(FRI)
  })

  it('today() 自己也会发现跨天', () => {
    const e = env({ timetable: false })
    e.at(THU, '07:00')
    e.todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 25 })
    e.at(FRI, '06:30')
    expect(e.todo.today().blocks.map((b) => b.date)).toEqual([FRI])
  })
})

describe('操作不成立时报清楚', () => {
  it('段已经不在了、任务已经完成', () => {
    const e = env()
    const t = report(e)
    expect(() => e.todo.check(99999)).toThrow('这一段已经不在了')
    e.todo.finish(t.id, { done: true })
    expect(() => e.todo.finish(t.id, { done: true })).toThrow('已经完成')
    const daily = saveTask(e.db, { title: '背单词', kind: 'daily', estimateMin: 25 })
    expect(() => e.todo.finish(daily.id, { done: true })).toThrow('每日必做')
  })
})

describe('005 迁移：排程块的 id 只增不复用', () => {
  it('重排删掉的块的 id 不会给新块：页面上旧的 id 只会「找不到」，不会勾到别的段', () => {
    const e = env()
    report(e)
    const [first, second] = e.todo.today().blocks
    const maxBefore = Math.max(...listBlocks(e.db).map((b) => b.id!))
    e.at(THU, '17:20')
    e.todo.skip(first.id) // 删掉 16:10 那段，60 分钟回队列，重排出新的段
    const blocks = listBlocks(e.db)
    expect(blocks.map((b) => b.id)).not.toContain(first.id)
    for (const b of blocks) if (b.id !== second.id) expect(b.id!).toBeGreaterThan(maxBefore)
    expect(() => e.todo.check(first.id)).toThrow('这一段已经不在了')
  })

  it('勾掉一段后重排，后面时间没变的段保留原来的 id', () => {
    const e = env()
    report(e)
    const [first, second] = e.todo.today().blocks
    e.at(THU, '17:12')
    e.todo.check(first.id)
    expect(e.todo.today().blocks.map((b) => b.id)).toEqual([first.id, second.id])
  })

  it('从 004 升到 005 时原来的块原样保留', async () => {
    const { MIGRATIONS, migrate, openDb } = await import('../app/main/db')
    const db = openDb(':memory:')
    try {
      migrate(db, MIGRATIONS.slice(0, 4))
      db.run("INSERT INTO task (title, kind, estimate_min, remaining_min, splittable, created_at, updated_at) VALUES ('x', 'flexible', 60, 60, 1, 0, 0)")
      db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (1, '2026-10-22', 600, 660, 'done', 0)")
      db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (1, '2026-10-22', 700, 730, 'planned', 0)")
      const before = listBlocks(db)
      migrate(db, MIGRATIONS)
      expect(listBlocks(db)).toEqual(before)
      db.run('DELETE FROM schedule_block WHERE id = 2')
      const id = db.run("INSERT INTO schedule_block (task_id, date, start_min, end_min, status, created_at) VALUES (1, '2026-10-22', 800, 830, 'planned', 0)").lastInsertRowid
      expect(id).toBe(3)
    } finally {
      db.close()
    }
  })
})

describe('开题 4.5 / 4.7 全流程（设了 GSD_EVIDENCE_DIR 时写 todo_flow.json）', () => {
  it('录入 → 两段 → 第 1 段等待反馈 → 勾上 → 第 2 段勾掉问写完了吗 → 还有剩余 30 分钟回队列 → 勾掉 → 写完了', () => {
    const e = env()
    const steps: { at: string; action: string; today: string[]; remainingMin: number; status: string; events: string[] }[] = []
    let taskId = 0
    const step = (clock: string, action: string, fn: () => void) => {
      e.at(THU, clock)
      const before = e.events.length
      fn()
      const t = getTask(e.db, taskId)!
      steps.push({
        at: `${THU} ${clock}`,
        action,
        today: todayLines(e).map((l) => {
          const b = e.todo.today().blocks.find((x) => l.startsWith(`${String(Math.floor(x.startMin / 60)).padStart(2, '0')}:${String(x.startMin % 60).padStart(2, '0')}`))
          return b ? `${l} ${blockState(b, { date: THU, minute: Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) })}` : l
        }),
        remainingMin: t.remainingMin,
        status: t.status,
        events: e.events.slice(before).map((x) => `${x.type}${x.type === 'task_done' ? ` #${x.taskId} ${x.title} ${x.source}` : ''}`),
      })
    }
    step('15:58', '录入「实验报告，明天 18:00 前交，120 分钟，可分段」', () => {
      taskId = e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 }).id
    })
    const [a, b] = e.todo.today().blocks
    step('17:15', '第 1 段 16:10–17:10 过了时间没勾（只看，不操作）', () => {})
    step('17:16', '勾上第 1 段', () => e.todo.check(a.id))
    let ask = false
    step('20:31', '勾上第 2 段', () => (ask = e.todo.check(b.id).askFinished))
    expect(ask).toBe(true)
    step('20:32', '回答「还有剩余，还要 30 分钟」', () => e.todo.finish(taskId, { done: false, moreMin: 30 }))
    const third = e.todo.today().blocks.find((x) => x.status === 'planned')!
    expect(third.startMin).toBeGreaterThanOrEqual(20 * 60 + 32)
    step('21:40', '勾上新排的第 3 段', () => (ask = e.todo.check(third.id).askFinished))
    expect(ask).toBe(true)
    step('21:41', '回答「写完了」', () => e.todo.finish(taskId, { done: true }))

    expect(steps.map((s) => s.remainingMin)).toEqual([120, 120, 60, 0, 30, 0, 0])
    expect(steps.at(-1)!.status).toBe('done')
    expect(steps[1].today[0]).toContain('awaiting')
    expect(steps.flatMap((s) => s.events)).toHaveLength(3)
    writeEvidence('todo_flow.json', {
      what: '开题 4.5 / 4.7 的待办全流程：第 8 周周四（开题 4.3 的课表与默认作息），在主进程逻辑（TodoService + 内存库）里逐步操作',
      passed: true,
      steps,
    })
  })
})

describe('改了就通知窗口重读（12-09 Windows：桌面待办卡不跟着变）', () => {
  it('新建、勾选、写完了、重排确认各通知一次；只读不通知；改库失败不通知', () => {
    const e = env()
    const t = report(e)
    expect(e.changes).toEqual(['task_add'])
    e.todo.today()
    e.todo.tasks()
    expect(e.changes).toEqual(['task_add'])
    const [a] = e.todo.today().blocks
    e.at(THU, '17:00')
    e.todo.check(a.id)
    expect(e.changes.at(-1)).toBe('check')
    e.todo.finish(t.id, { done: true })
    expect(e.changes.at(-1)).toBe('finish')
    const n = e.changes.length
    expect(() => e.todo.saveTask({ title: '过期', kind: 'homework', deadline: { date: THU, time: '08:00' }, estimateMin: 30 })).toThrow()
    expect(e.changes).toHaveLength(n)
    e.todo.commit('reschedule_confirm', () => undefined)
    expect(e.changes.at(-1)).toBe('reschedule_confirm')
  })

  it('跨天重排也通知（桌面卡第二天自己换成新的一天）', () => {
    const e = env()
    report(e)
    e.todo.today()
    const n = e.changes.length
    e.at(FRI, '07:00')
    e.todo.today()
    expect(e.changes.slice(n)).toEqual(['new_day'])
  })
})
