/**
 * 待办测试的环境：内存库 + 开题 4.3 的课表（第 8 周周四）+ 可以拨的假时钟 + 记下发出的事件。
 */
import { MIGRATIONS, migrate, openDb, type Db } from '../../app/main/db'
import { saveCourse, setTerm } from '../../app/main/db/timetable'
import { EventBus } from '../../app/main/events'
import { RescheduleService } from '../../app/main/reschedule'
import { TodoService } from '../../app/main/todo'
import type { AppEvent } from '@shared/events'
import { spanText } from '@shared/schedule'

export const THU = '2026-10-22'
export const FRI = '2026-10-23'

export interface TodoEnv {
  db: Db
  todo: TodoService
  /** 重排确认（6 号分支），和 todo 用同一个假时钟 */
  reschedule: RescheduleService
  events: AppEvent[]
  /** TodoService.onChange 收到的 reason（重排写库后通知窗口重读） */
  changes: string[]
  /** 假时钟（给别的服务用，比如 7 号的提醒） */
  clock: () => Date
  /** 把时钟拨到某天某时（'HH:MM'） */
  at(date: string, clock: string): void
  /** 把时钟拨到某个毫秒时间戳 */
  setTime(ms: number): void
  close(): void
}

export function todoEnv(opts: { timetable?: boolean } = {}): TodoEnv {
  const db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  if (opts.timetable !== false) {
    const s = (weekday: number, a: number, b: number, weeksText: string, room: string) => ({ weekday, startPeriod: a, endPeriod: b, weeksText, room })
    setTerm(db, { date: THU, week: 8 })
    saveCourse(db, { name: '高等数学', teacher: '', slots: [s(4, 1, 2, '1-16周', 'A203')] })
    saveCourse(db, { name: '计算机网络', teacher: '', slots: [s(4, 3, 4, '2-16周(双)', 'B305')] })
    saveCourse(db, { name: '大学物理实验', teacher: '', slots: [s(4, 5, 6, '1-8,10-16周', '实验楼402')] })
  }
  let current = new Date(`${THU}T07:00:00`)
  const bus = new EventBus((err) => {
    throw err
  })
  const events: AppEvent[] = []
  bus.onAny((e) => events.push(e))
  const changes: string[] = []
  const todo = new TodoService({ db, emit: (e) => bus.emit(e), clock: () => current, onChange: (r) => changes.push(r) })
  const reschedule = new RescheduleService({ db, todo, clock: () => current })
  return {
    db,
    todo,
    reschedule,
    events,
    changes,
    clock: () => current,
    at(date, clock) {
      current = new Date(`${date}T${clock}:00`)
    },
    setTime(ms) {
      current = new Date(ms)
    },
    close: () => db.close(),
  }
}

/** 今天的阶段写成「16:10–17:10 实验报告 1/2 planned」 */
export function todayLines(env: TodoEnv): string[] {
  return env.todo.today().blocks.map((b) => `${spanText([b.startMin, b.endMin])} ${b.title} ${b.index}/${b.count} ${b.status}`)
}
