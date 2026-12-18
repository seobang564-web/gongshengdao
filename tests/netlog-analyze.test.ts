// 15 号：Windows 抓包分析（scripts/netlog-analyze.mjs，SPEC-0-3）
import { describe, expect, it } from 'vitest'
// @ts-expect-error 纯 JS 脚本，没有类型
import { analyze, parseNetLog } from '../scripts/netlog-analyze.mjs'

const constants = { timeTickOffset: '1000', logEventTypes: { URL_REQUEST_START_JOB: 2, UPLOAD_DATA_STREAM_INIT: 3 } }
const req = (id: number, t: number, url: string, upload = 0) => [
  { type: 2, time: String(t), source: { id }, params: { url, method: upload ? 'POST' : 'GET' } },
  ...(upload ? [{ type: 3, time: String(t), source: { id }, params: { total_size: upload } }] : []),
]
const phases = [
  { name: 'idle', start: 1000, end: 2000 },
  { name: 'import', start: 2000, end: 3000 },
  { name: 'chat', start: 3000, end: 4000 },
]

describe('抓包分析', () => {
  it('导入时没有请求、聊天只连模型接口 → 通过；查询串不出现', () => {
    const log = { constants, events: [...req(1, 2500, 'https://api.deepseek.com/chat/completions?k=secret', 900)] }
    const r = analyze(log, [{ t: 3500, proc: 'gongshengdao', ip: '1.2.3.4', port: 443 }], phases, { '1.2.3.4': 'api.deepseek.com' })
    expect(r.byPhase.chat.hosts['https://api.deepseek.com']).toMatchObject({ requests: 1, uploadBytes: 900 })
    expect(r.byPhase.chat.tcp.main['api.deepseek.com:443']).toBe(1)
    expect(r.verdict).toMatchObject({ importNoRequests: true, importNoImage: true, chatOnlyModelHosts: true, ocrNoConnections: true, ok: true })
    expect(JSON.stringify(r)).not.toContain('secret')
  })
  it('导入时上传大块数据、连了别的域名、识别服务连网 → 不通过', () => {
    const log = { constants, events: [...req(1, 1500, 'https://api.deepseek.com/x', 300_000), ...req(2, 2500, 'https://example.com/a'), ...req(3, 1600, 'https://api.deepseek.com/chat', 100)] }
    const r = analyze(log, [{ t: 1600, proc: 'gsd-ocr', ip: '5.6.7.8', port: 443 }], phases)
    expect(r.verdict.importNoRequests).toBe(false)
    expect(r.verdict.importNoImage).toBe(false)
    expect(r.verdict.ocrNoConnections).toBe(false)
    expect(r.verdict.unexpectedHosts).toEqual(['example.com'])
    expect(r.verdict.ok).toBe(false)
  })
  // 注意 NetLog 的时刻要加上 timeTickOffset（1000）：200 → 空闲，1200 → 导入，2200 → 聊天
  it('Chromium 自己下载拼写字典：单列出来，不算意外域名（用户 12-18 定）；别的 GET 照样不通过', () => {
    const dict = [
      ...req(1, 200, 'https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic'),
      ...req(2, 1200, 'https://rr1---sn-x.gvt1-cn.com/edgedl/chrome/dict/en-us-10-2.bdic'),
      ...req(3, 2500, 'https://api.deepseek.com/chat/completions', 900),
    ]
    const r = analyze({ constants, events: dict }, [], phases)
    expect(r.verdict.unexpectedHosts).toEqual([])
    expect(r.verdict.importNoImage).toBe(true)
    expect(r.verdict.chromiumDict).toEqual({ requests: 2, hosts: ['redirector.gvt1.com', 'rr1---sn-x.gvt1-cn.com'], uploadBytes: 0 })
    expect(r.verdict.ok).toBe(true)
    const other = analyze({ constants, events: [...dict, ...req(4, 300, 'https://redirector.gvt1.com/edgedl/other/x.bin')] }, [], phases)
    expect(other.verdict.unexpectedHosts).toEqual(['redirector.gvt1.com'])
    expect(other.verdict.ok).toBe(false)
  })
  it('没写完的 NetLog 也能读', () => {
    const full = JSON.stringify({ constants, events: [...req(1, 3500, 'https://api.deepseek.com/c', 10), ...req(2, 3600, 'https://api.deepseek.com/d')] })
    const cut = full.slice(0, full.length - 30)
    expect(parseNetLog(cut).events.length).toBeGreaterThan(0)
  })
})
