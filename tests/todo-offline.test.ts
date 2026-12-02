/**
 * SPEC-0-4：断网时查看课表、待办、勾选都可用。
 *
 * 两种证明：
 *   1. 把能联网的入口全换成「一调用就抛错」——fetch、http / https / http2 / net / tls / dns / dgram——
 *      再走一遍：设学期、录课、查今天的课、录任务、看待办卡、勾选、写完了吗、改作息。全部成功，网络入口一次都没被调用。
 *   2. 静态检查：待办和课表相关的源码（主进程、shared、页面）没有引用网络模块，没有 fetch / XMLHttpRequest / WebSocket，
 *      也没有写死的 http(s) 地址。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import dgram from 'node:dgram'
import dns from 'node:dns'
import http from 'node:http'
import http2 from 'node:http2'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { getDay } from '../app/main/db/timetable'
import { writeEvidence } from './helpers/evidence'
import { FRI, THU, todoEnv } from './helpers/todo-env'

const ROOT = join(__dirname, '..')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|vue)$/.test(name) ? [p] : []
  })
}
const files = [
  join(ROOT, 'app/main/todo.ts'),
  join(ROOT, 'app/main/reschedule.ts'),
  ...walk(join(ROOT, 'app/shared/reschedule')),
  ...walk(join(ROOT, 'app/main/db')),
  ...walk(join(ROOT, 'app/shared/schedule')),
  ...walk(join(ROOT, 'app/shared/timetable')),
  ...walk(join(ROOT, 'app/shared/todo')),
  join(ROOT, 'app/renderer/src/pages/TodoPage.vue'),
  join(ROOT, 'app/renderer/src/pages/TimetablePage.vue'),
  join(ROOT, 'app/renderer/src/todo.ts'),
  join(ROOT, 'app/renderer/src/components/TodoCard.vue'),
  join(ROOT, 'app/renderer/src/components/TaskList.vue'),
  join(ROOT, 'app/renderer/src/components/TaskEditor.vue'),
  join(ROOT, 'app/renderer/src/components/FinishDialog.vue'),
  join(ROOT, 'app/renderer/src/components/TodayCourses.vue'),
  join(ROOT, 'app/renderer/src/settings/RoutinePage.vue'),
  // 6 号分支：重排确认
  join(ROOT, 'app/renderer/src/reschedule.ts'),
  join(ROOT, 'app/renderer/src/components/RescheduleCard.vue'),
  join(ROOT, 'app/renderer/src/components/EventEditor.vue'),
]

describe('SPEC-0-4 断网可用', () => {
  const spies: MockInstance[] = []
  let realFetch: typeof globalThis.fetch

  beforeEach(() => {
    const block = (what: string) => () => {
      throw new Error(`断网测试：不应该联网（${what}）`)
    }
    realFetch = globalThis.fetch
    globalThis.fetch = vi.fn(block('fetch')) as unknown as typeof fetch
    const targets: [object, string][] = [
      [http, 'request'],
      [http, 'get'],
      [https, 'request'],
      [https, 'get'],
      [http2, 'connect'],
      [net, 'connect'],
      [net, 'createConnection'],
      [tls, 'connect'],
      [dns, 'lookup'],
      [dns, 'resolve'],
      [dgram, 'createSocket'],
    ]
    for (const [mod, fn] of targets) spies.push(vi.spyOn(mod as Record<string, () => unknown>, fn).mockImplementation(block(fn)))
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    for (const s of spies.splice(0)) s.mockRestore()
  })

  it('网络入口全部堵死时：看课表、录任务、看待办卡、勾选、写完了吗、改作息都正常', () => {
    const e = todoEnv() // 设学期、录课（第 8 周周四）
    try {
      // 查看课表
      expect(getDay(e.db, THU).courses.map((c) => c.name)).toEqual(['高等数学', '计算机网络', '大学物理实验'])
      // 录入 → 自动排程 → 待办卡
      e.at(THU, '15:58')
      const t = e.todo.saveTask({ title: '实验报告', kind: 'homework', deadline: { date: FRI, time: '18:00' }, estimateMin: 120 })
      const [a, b] = e.todo.today().blocks
      expect([a.startMin, b.startMin]).toEqual([16 * 60 + 10, 19 * 60 + 30])
      // 勾选扣时、最后一段问写完了吗、写完了
      e.at(THU, '17:12')
      expect(e.todo.check(a.id).task.remainingMin).toBe(60)
      e.at(THU, '20:31')
      expect(e.todo.check(b.id).askFinished).toBe(true)
      expect(e.todo.finish(t.id, { done: true }).status).toBe('done')
      expect(e.events.filter((x) => x.type === 'task_done')).toHaveLength(2)
      // 任务列表、作息设置
      expect(e.todo.tasks()).toHaveLength(1)
      e.todo.setConfig({ dayEnd: '22:30' })
      expect(e.todo.scheduleSettings().config.dayEnd).toBe('22:30')
    } finally {
      e.close()
    }
    expect(globalThis.fetch).not.toHaveBeenCalled()
    for (const s of spies) expect(s).not.toHaveBeenCalled()
    writeEvidence('spec_0_4.json', {
      spec: 'SPEC-0-4 核心日程功能（查看课表、待办、勾选）在断网时可用',
      blocked: ['fetch', 'http.request', 'http.get', 'https.request', 'https.get', 'http2.connect', 'net.connect', 'net.createConnection', 'tls.connect', 'dns.lookup', 'dns.resolve', 'dgram.createSocket'],
      steps: ['查看今天的课', '录入作业并自动排程', '看待办卡', '勾第 1 段（扣时）', '勾第 2 段（问写完了吗）', '写完了', '任务列表', '改作息并重排'],
      networkCalls: 0,
      passed: true,
      staticCheck: files.map((f) => relative(ROOT, f)),
    })
  })
})

describe('SPEC-0-4 静态检查：待办、课表相关的源码不联网', () => {
  const BAD: [RegExp, string][] = [
    [/from\s+['"](node:)?(http|https|http2|net|tls|dns|dgram)['"]/, '引用了网络模块'],
    [/require\(\s*['"](node:)?(http|https|http2|net|tls|dns|dgram)['"]/, '引用了网络模块'],
    [/\bnet\.request\b|\bfrom\s+['"]electron['"]/, '引用了 electron（可能用到 net）'],
    [/\bfetch\s*\(/, '用了 fetch'],
    [/\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/, '用了浏览器的网络接口'],
    [/['"`]https?:\/\//, '写死了网络地址'],
  ]

  it.each(files.map((f) => [relative(ROOT, f), f]))('%s', (_name, file) => {
    // 去掉注释再查：注释里提到「联网」不算
    const code = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
    for (const [re, why] of BAD) expect(re.test(code), `${why}：${re}`).toBe(false)
  })
})
