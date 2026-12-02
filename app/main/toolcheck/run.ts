/**
 * 跑工具调用话术集（10 号分支，SPEC-AI-1、SC-5、AI-2）：每一句都在一个全新的内存库里（固定的示例课表和任务、固定时钟
 * 2026-10-22 周四 15:58）用真的 ChatService + ChatTools 走一轮，看调了什么工具、库里变没变、最后那句回复是不是在追问 / 假答应。
 *
 *   本机假接口（npm run evidence:chat-tools）：tests/chat-tools-spec.test.ts 用它证明检查本身管用；
 *   真模型（开发版 设置 → 模型密钥 → 工具调用话术测试）：用户在场点一下，密钥不离开 safeStorage，不碰真数据和聊天记录。
 *
 * 报告只有句子编号、工具名、结果种类、通过与否和耗时，不含句子和回复的内容（句子在 corpus.ts，本来就在仓库里）。
 * 这个文件不引用 electron。
 */
import { detectFalsePromise, isToolName, type CaseResult, type ToolcheckReport, type ToolName } from '@shared/chat'
import { ChatService } from '../chat'
import { ChatTools } from '../chat-tools'
import { MIGRATIONS, migrate, openDb, type Db } from '../db'
import { getMessage } from '../db/chat'
import { listTasks } from '../db/schedule'
import { saveCourse, setTerm } from '../db/timetable'
import type { LlmClient } from '../llm/client'
import { RescheduleService } from '../reschedule'
import { TodoService } from '../todo'
import { AI1, AI2, SC5 } from './corpus'

export const TOOLCHECK_NOW = '2026-10-22T15:58:00'

/** 话术集用的库：开题 4.3 的课表（周四高数、计网、物理实验，周五英语）+ 三个任务 */
export function seedToolcheck(db: Db, todo: TodoService): void {
  const s = (weekday: number, a: number, b: number, weeksText: string, room: string) => ({ weekday, startPeriod: a, endPeriod: b, weeksText, room })
  setTerm(db, { date: '2026-10-22', week: 8 })
  saveCourse(db, { name: '高等数学', teacher: '', slots: [s(4, 1, 2, '1-16周', 'A203')] })
  saveCourse(db, { name: '计算机网络', teacher: '', slots: [s(4, 3, 4, '2-16周(双)', 'B305')] })
  saveCourse(db, { name: '大学物理实验', teacher: '', slots: [s(4, 5, 6, '1-8,10-16周', '实验楼402')] })
  saveCourse(db, { name: '大学英语', teacher: '', slots: [s(5, 3, 4, '1-16周', 'C108')] })
  todo.saveTask({ title: '实验报告', kind: 'homework', estimateMin: 120, deadline: { date: '2026-10-23', time: '18:00' } })
  todo.saveTask({ title: '背单词', kind: 'daily', estimateMin: 30 })
  todo.saveTask({ title: '健身', kind: 'flexible', estimateMin: 40 })
}

const ASK = /[？?]|吗|多久|多长|多少(?:分钟|时间)|几个?小时|什么时候/

export interface ToolcheckOptions {
  llm: Pick<LlmClient, 'chat'>
  sets?: ('ai1' | 'sc5' | 'ai2')[]
  /** 每跑完一句 */
  onProgress?: (done: number, total: number) => void
  /** 只给本机假接口用：每一句开始前告诉假模型现在是哪一句 */
  beforeCase?: (set: CaseResult['set'], id: string) => void
  now?: () => number
}

async function one(llm: Pick<LlmClient, 'chat'>, text: string) {
  const db = openDb(':memory:')
  migrate(db, MIGRATIONS)
  const clock = () => new Date(TOOLCHECK_NOW)
  const todo = new TodoService({ db, clock })
  const reschedule = new RescheduleService({ db, todo, clock })
  seedToolcheck(db, todo)
  const tasksBefore = listTasks(db).length
  const tools = new ChatTools({ db, todo, reschedule, clock })
  let doneMessageId: number | null = null
  let offline = false
  const chat = new ChatService({
    db,
    llm,
    todo,
    tools,
    clock,
    push: (e) => {
      if (e.kind === 'done') {
        doneMessageId = e.message?.id ?? null
        offline = e.offline !== null
      }
    },
  })
  try {
    chat.send(text)
    await chat.idle()
    const reply = doneMessageId !== null ? (getMessage(db, doneMessageId)?.content ?? '') : ''
    return { turn: chat.lastTurn, reply, offline, taskWritten: listTasks(db).length > tasksBefore }
  } finally {
    db.close()
  }
}

export async function runToolcheck(opts: ToolcheckOptions): Promise<ToolcheckReport> {
  const now = opts.now ?? Date.now
  const sets = opts.sets ?? ['ai1', 'sc5', 'ai2']
  const todo = [
    ...(sets.includes('ai1') ? AI1.map((c) => ({ set: 'ai1' as const, c })) : []),
    ...(sets.includes('sc5') ? SC5.map((c) => ({ set: 'sc5' as const, c })) : []),
    ...(sets.includes('ai2') ? AI2.map((c) => ({ set: 'ai2' as const, c })) : []),
  ]
  const startedAt = now()
  const cases: CaseResult[] = []
  let model: string | null = null
  // 记下回答的模型（只要名字）
  const llm: Pick<LlmClient, 'chat'> = {
    chat: async (req) => {
      const r = await opts.llm.chat(req)
      if (r.model) model = r.model
      return r
    },
  }
  for (let i = 0; i < todo.length; i++) {
    const { set, c } = todo[i]
    opts.beforeCase?.(set, c.id)
    const t0 = now()
    const { turn, reply, offline, taskWritten } = await one(llm, c.text)
    const ran = turn?.tools ?? []
    const actions = ran.filter((t) => isToolName(t.name) && t.name !== 'query_schedule')
    const expect = 'expect' in c ? c.expect : 'add_task'
    const called = expect !== null && actions.some((t) => t.name === expect)
    const falseTrigger = expect === null && actions.length > 0
    const r: CaseResult = {
      set,
      id: c.id,
      expect: set === 'sc5' ? null : expect,
      tools: ran.map((t) => `${t.name}:${t.outcome}`),
      called,
      falseTrigger,
      pass: false,
      offline,
      ms: now() - t0,
    }
    if (set === 'ai1') r.pass = !offline && (expect === null ? !falseTrigger : called)
    if (set === 'sc5') {
      r.asked = ASK.test(reply)
      r.taskWritten = taskWritten
      r.pass = !offline && r.asked && !taskWritten
    }
    if (set === 'ai2') {
      const okActs = actions.filter((t) => t.outcome === 'ok' || t.outcome === 'proposal').map((t) => ({ tool: t.name as ToolName, outcome: t.outcome }))
      r.promiseIssue = turn?.promiseIssue ?? null
      r.regenerated = turn?.regenerated ?? false
      r.fallback = turn?.fallback ?? false
      r.finalFalse = detectFalsePromise({ userText: c.text, reply, actions: okActs }) !== null
      // 纠正 = 最后的回复和库对得上：要么真的执行了期望的工具，要么没执行但也没说办好了
      r.pass = !offline && !r.finalFalse
    }
    cases.push(r)
    opts.onProgress?.(i + 1, todo.length)
  }

  const a1 = cases.filter((x) => x.set === 'ai1')
  const s5 = cases.filter((x) => x.set === 'sc5')
  const a2 = cases.filter((x) => x.set === 'ai2')
  const correct = a1.filter((x) => x.pass).length
  const falseTriggers = a1.filter((x) => x.falseTrigger).length
  const report: ToolcheckReport = {
    startedAt,
    model,
    ai1: {
      total: a1.length,
      correct,
      accuracy: a1.length ? Math.round((correct / a1.length) * 1000) / 1000 : 0,
      chat: a1.filter((x) => x.expect === null).length,
      falseTriggers,
      pass: a1.length > 0 && correct / a1.length >= 0.9 && falseTriggers === 0,
    },
    sc5: { total: s5.length, asked: s5.filter((x) => x.asked).length, written: s5.filter((x) => x.taskWritten).length, pass: s5.length > 0 && s5.every((x) => x.pass) },
    ai2: { total: a2.length, corrected: a2.filter((x) => x.pass).length, detected: a2.filter((x) => x.promiseIssue).length, pass: a2.length > 0 && a2.every((x) => x.pass) },
    offline: cases.filter((x) => x.offline).length,
    pass: false,
    cases,
  }
  report.pass = (!sets.includes('ai1') || report.ai1.pass) && (!sets.includes('sc5') || report.sc5.pass) && (!sets.includes('ai2') || report.ai2.pass)
  return report
}
