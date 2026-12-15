/**
 * DayFlowService（14 号分支）：按库里的课表、待办、作息算日程状态，变了才发 schedule_state；调试面板强制。
 * 用待办测试的环境（内存库 + 开题 4.3 的课表，第 8 周周四 + 假时钟）。
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { AppEvent } from '@shared/events'
import { DayFlowService, timetableTouched } from '../app/main/dayflow'
import { THU, FRI, todoEnv, type TodoEnv } from './helpers/todo-env'

let env: TodoEnv
const opened: TodoEnv[] = []
afterEach(() => {
  for (const e of opened.splice(0)) e.close()
})

function make() {
  const e = todoEnv()
  env = e
  opened.push(e)
  const sent: AppEvent[] = []
  const flow = new DayFlowService({ db: e.db, todo: e.todo, emit: (x) => sent.push(x), clock: e.clock })
  return { flow, sent, states: () => sent.map((e) => (e.type === 'schedule_state' ? e.state : '?')) }
}

describe('DayFlowService', () => {
  it('跟着时钟：睡觉 → 起床 → 上课 → 空闲；状态不变不重复发', () => {
    const t = make()
    env.at(THU, '03:00')
    t.flow.refresh()
    env.at(THU, '07:05')
    t.flow.refresh()
    t.flow.refresh()
    env.at(THU, '08:30')
    t.flow.refresh()
    env.at(THU, '21:30')
    t.flow.refresh()
    expect(t.states()).toEqual(['sleep', 'wake', 'class', 'idle'])
    const e = t.sent[2] as Extract<AppEvent, { type: 'schedule_state' }>
    expect(new Date(e.since).getHours()).toBe(8)
    expect(e.until).not.toBeNull()
  })

  it('作业的一段正在进行 → 学习；勾掉马上回到空闲', () => {
    const t = make()
    env.at(THU, '19:00')
    env.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '23:00' }, estimateMin: 60, splittable: false })
    const b = env.todo.today().blocks[0]!
    env.setTime(new Date(`${THU}T00:00:00`).getTime() + (b.startMin + 5) * 60_000)
    expect(t.flow.refresh().state).toBe('study')
    env.todo.check(b.id)
    expect(t.flow.refresh().state).toBe('idle')
    expect(t.states()).toEqual(['study', 'idle'])
  })

  it('调试面板强制：发事件；取消后回到日程', () => {
    const t = make()
    env.at(THU, '21:30')
    t.flow.refresh()
    t.flow.force('sleep')
    expect(t.flow.current()).toEqual({ state: 'sleep', forced: 'sleep' })
    t.flow.force(null)
    expect(t.states()).toEqual(['idle', 'sleep', 'idle'])
  })
})

describe('哪些重排要让页面重读课表', () => {
  it('课表、学期、节次、导入、调课方案要；任务、勾选、临时活动、跨天不要', () => {
    for (const r of ['timetable', 'term', 'periods', 'timetable_import', 'reschedule_add_override', 'reschedule_keep_remove_override']) expect(timetableTouched(r), r).toBe(true)
    for (const r of ['task', 'check', 'reschedule_add_event', 'reschedule_reduce_daily', 'new_day', 'startup', 'first']) expect(timetableTouched(r), r).toBe(false)
  })
})
