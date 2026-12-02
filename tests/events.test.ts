/** 事件的结构检查和事件总线。 */
import { describe, expect, it, vi } from 'vitest'
import { APP_EVENT_TYPES, isAppEvent, type AppEvent } from '@shared/events'
import { EventBus } from '../app/main/events'

const SAMPLES: Record<(typeof APP_EVENT_TYPES)[number], AppEvent> = {
  reminder: { type: 'reminder', reminderId: 12, kind: 'class_start', ref: { kind: 'course_slot', id: 3 }, title: '高等数学', at: 1_800_000_000_000 },
  task_done: { type: 'task_done', taskId: 7, title: '离散数学作业', source: 'chat', at: 1_800_000_000_000 },
  deadline_risk: { type: 'deadline_risk', taskId: 7, title: '离散数学作业', deadline: 1_800_000_000_000, shortfallMinutes: 45, gapMinutes: 40, overdue: false, reminderId: 13, level: 2 },
  schedule_state: { type: 'schedule_state', state: 'study', since: 1_800_000_000_000, until: null },
}

describe('isAppEvent', () => {
  it('四种事件的样例都通过', () => {
    for (const type of APP_EVENT_TYPES) expect(isAppEvent(SAMPLES[type]), type).toBe(true)
  })

  it('过一遍 IPC（JSON 序列化）以后仍然通过', () => {
    for (const type of APP_EVENT_TYPES) {
      expect(isAppEvent(JSON.parse(JSON.stringify(SAMPLES[type]))), type).toBe(true)
    }
  })

  it.each([
    ['不是对象', 'task_done'],
    ['null', null],
    ['没见过的类型', { type: 'party' }],
    ['少字段', { type: 'task_done', taskId: 7 }],
    ['id 不是正整数', { ...SAMPLES.task_done, taskId: 0 }],
    ['时间传成了字符串', { ...SAMPLES.task_done, at: '2026-11-30' }],
    ['枚举值不认识', { ...SAMPLES.schedule_state, state: 'party' }],
    ['提醒指向的对象不认识', { ...SAMPLES.reminder, ref: { kind: 'cat', id: 1 } }],
    ['风险档位超出范围', { ...SAMPLES.deadline_risk, level: 4 }],
    ['缺口不是正数', { ...SAMPLES.deadline_risk, shortfallMinutes: 0 }],
    ['风险没带 overdue', { ...SAMPLES.deadline_risk, overdue: undefined }],
    ['提醒没带 reminderId', { ...SAMPLES.reminder, reminderId: undefined }],
    ['提醒指向的对象不认识', { ...SAMPLES.reminder, ref: { kind: 'task', id: 3 } }],
    ['until 没填', { type: 'schedule_state', state: 'idle', since: 1 }],
  ])('拒绝：%s', (_name, value) => {
    expect(isAppEvent(value)).toBe(false)
  })
})

describe('EventBus', () => {
  it('按类型订阅只收到那一种，onAny 全收到', () => {
    const bus = new EventBus()
    const done = vi.fn()
    const any = vi.fn()
    bus.on('task_done', done)
    bus.onAny(any)
    bus.emit(SAMPLES.task_done)
    bus.emit(SAMPLES.reminder)
    expect(done).toHaveBeenCalledTimes(1)
    expect(done).toHaveBeenCalledWith(SAMPLES.task_done)
    expect(any).toHaveBeenCalledTimes(2)
  })

  it('取消订阅以后不再收到', () => {
    const bus = new EventBus()
    const handler = vi.fn()
    const off = bus.on('reminder', handler)
    off()
    bus.emit(SAMPLES.reminder)
    expect(handler).not.toHaveBeenCalled()
  })

  it('结构不对的事件发不出去', () => {
    const bus = new EventBus()
    const any = vi.fn()
    bus.onAny(any)
    expect(() => bus.emit({ type: 'task_done', taskId: 7 } as unknown as AppEvent)).toThrow(/事件结构不对/)
    expect(any).not.toHaveBeenCalled()
  })

  it('一个订阅者抛错不影响其他订阅者，错误交给 onHandlerError', () => {
    const onError = vi.fn()
    const bus = new EventBus(onError)
    const boom = new Error('boom')
    const after = vi.fn()
    bus.on('task_done', () => {
      throw boom
    })
    bus.on('task_done', after)
    bus.emit(SAMPLES.task_done)
    expect(after).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(boom, SAMPLES.task_done)
  })
})
