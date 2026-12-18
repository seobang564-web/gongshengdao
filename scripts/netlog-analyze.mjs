/**
 * Windows 抓包的分析（15 号分支，SPEC-0-3）：读 Chromium 的 NetLog（--log-net-log）和按秒记的进程 TCP 连接，
 * 按演示的几个阶段（空闲 / 导入课表 / 聊天）数：连了哪些域名、几次请求、上传了多少字节；识别服务进程有没有连网。
 * 只出域名、次数、字节数，不出路径以外的东西（URL 只留 协议 + 域名 + 路径，去掉查询串）。
 *
 * 用法：node scripts/netlog-analyze.mjs <netlog.json> <tcp.jsonl> <phases.json> <dns.json> <输出.json>
 * 纯函数 analyze() 给测试用（tests/netlog-analyze.test.ts）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** 允许连的：两家模型的接口（SPEC-0-3：发往云端的只有当次对话要的文字） */
export const MODEL_HOSTS = ['api.deepseek.com', 'dashscope.aliyuncs.com']
/** Chromium 自己下载的英文拼写字典（新数据目录第一次启动时，redirector.gvt1.com → gvt1-cn.com 子域名）：
 *  GET、不带请求体、不含用户数据，不属于 SPEC-0-3 管的「发往云端的内容」，用户 12-18 定单列、不算不通过 */
export function isChromiumDict(r) {
  return r.method === 'GET' && r.upload === 0 && /^\/edgedl\/chrome\/dict\//.test(r.path)
}
/** 上传超过这么多就可能带了图片 */
export const IMAGE_BYTES = 64 * 1024

/** NetLog 可能没写完（应用被强退）：去掉最后半条事件，补上结尾再解析 */
export function parseNetLog(text) {
  try {
    return JSON.parse(text)
  } catch {
    // 从后往前找一个能接上 ]} 的 }，最多试 200 次（正常的 NetLog 一行一条事件，第一次就对）
    let cut = text.length
    for (let i = 0; i < 200; i++) {
      cut = text.lastIndexOf('}', cut - 1)
      if (cut < 0) break
      try {
        return JSON.parse(text.slice(0, cut + 1) + ']}')
      } catch {
        /* 再往前找 */
      }
    }
    throw new Error('NetLog 解析不了')
  }
}

function hostOf(url) {
  try {
    const u = new URL(url)
    return { scheme: u.protocol.replace(':', ''), host: u.hostname, path: u.pathname }
  } catch {
    return null
  }
}

/**
 * netlog：parseNetLog 的结果；tcp：[{t, proc, ip, port, state}]；phases：[{name, start, end}]（毫秒时间戳）；
 * dns：{ ip: 域名 }。返回每个阶段的统计和结论。
 */
export function analyze(netlog, tcp, phases, dns = {}) {
  const C = netlog.constants ?? {}
  const types = C.logEventTypes ?? {}
  const idOf = (name) => types[name]
  const offset = Number(C.timeTickOffset ?? 0)
  const START = idOf('URL_REQUEST_START_JOB')
  const UPLOAD = idOf('UPLOAD_DATA_STREAM_INIT')
  const bySource = new Map()
  for (const e of netlog.events ?? []) {
    const sid = e.source?.id
    if (sid === undefined) continue
    if (e.type === START && e.params?.url) {
      const h = hostOf(e.params.url)
      if (!h || !/^(https?|wss?)$/.test(h.scheme)) continue
      const r = bySource.get(sid) ?? { at: offset + Number(e.time), method: e.params.method ?? 'GET', ...h, upload: 0 }
      bySource.set(sid, r)
    } else if (e.type === UPLOAD && bySource.has(sid)) {
      bySource.get(sid).upload += Number(e.params?.total_size ?? 0)
    }
  }
  const requests = [...bySource.values()].sort((a, b) => a.at - b.at)
  const phaseOf = (t) => phases.find((p) => t >= p.start && t < p.end)?.name ?? 'outside'
  const out = {}
  for (const p of [...phases.map((x) => x.name), 'outside']) out[p] = { requests: 0, hosts: {}, uploadBytes: 0, tcp: { main: {}, ocr: {} } }
  for (const r of requests) {
    const o = out[phaseOf(r.at)]
    o.requests++
    o.uploadBytes += r.upload
    const k = `${r.scheme}://${r.host}`
    const h = (o.hosts[k] ??= { requests: 0, methods: {}, paths: {}, uploadBytes: 0, maxUploadBytes: 0 })
    h.requests++
    h.methods[r.method] = (h.methods[r.method] ?? 0) + 1
    h.paths[r.path] = (h.paths[r.path] ?? 0) + 1
    h.uploadBytes += r.upload
    h.maxUploadBytes = Math.max(h.maxUploadBytes, r.upload)
  }
  // 进程的 TCP 连接：同一个 (进程, ip, 端口) 在一个阶段里只算一次
  const seen = new Set()
  for (const c of tcp) {
    const ph = phaseOf(c.t)
    const who = /gsd-ocr/i.test(c.proc) ? 'ocr' : 'main'
    const key = `${ph}|${who}|${c.ip}|${c.port}`
    if (seen.has(key)) continue
    seen.add(key)
    const name = dns[c.ip] ?? c.ip
    const label = `${name}:${c.port}`
    out[ph].tcp[who][label] = (out[ph].tcp[who][label] ?? 0) + 1
  }
  const dict = requests.filter(isChromiumDict)
  const allHosts = new Set(requests.filter((r) => !isChromiumDict(r)).map((r) => r.host))
  const unexpected = [...allHosts].filter((h) => !MODEL_HOSTS.includes(h))
  const ocrConnections = Object.values(out).reduce((n, o) => n + Object.keys(o.tcp.ocr).length, 0)
  const importPhase = out.import
  const chatPhase = out.chat
  // 导入课表那一段：理想是 0 个请求；人物的问候 / 主动消息可能正好在这时说话（走模型接口、只带文字），
  // 所以判「没有图片」：只连模型接口、每个请求上传都不到 64 KB（一张课表图 base64 后是几百 KB）
  const verdict = {
    importNoRequests: importPhase ? importPhase.requests === 0 && Object.keys(importPhase.tcp.main).length === 0 : null,
    importNoImage: importPhase
      ? requests
          .filter((r) => phaseOf(r.at) === 'import' && !isChromiumDict(r))
          .every((r) => MODEL_HOSTS.includes(r.host) && r.upload < IMAGE_BYTES)
      : null,
    chatOnlyModelHosts: chatPhase
      ? chatPhase.requests > 0 && requests.filter((r) => phaseOf(r.at) === 'chat' && !isChromiumDict(r)).every((r) => MODEL_HOSTS.includes(r.host))
      : null,
    ocrNoConnections: ocrConnections === 0,
    unexpectedHosts: unexpected,
    chromiumDict: { requests: dict.length, hosts: [...new Set(dict.map((r) => r.host))], uploadBytes: dict.reduce((n, r) => n + r.upload, 0) },
  }
  verdict.ok = verdict.importNoImage === true && verdict.chatOnlyModelHosts === true && verdict.ocrNoConnections && unexpected.length === 0
  return { modelHosts: MODEL_HOSTS, phases: phases.map((p) => ({ name: p.name, seconds: Math.round((p.end - p.start) / 1000) })), byPhase: out, verdict }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [netlogFile, tcpFile, phasesFile, dnsFile, outFile] = process.argv.slice(2)
  const netlog = parseNetLog(readFileSync(netlogFile, 'utf8'))
  // 一次连接都没有时，连接记录文件根本不会建
  const tcp = (existsSync(tcpFile) ? readFileSync(tcpFile, 'utf8') : '')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l.replace(/^﻿/, ''))]
      } catch {
        return []
      }
    })
  const phases = JSON.parse(readFileSync(phasesFile, 'utf8'))
  let dns = {}
  try {
    dns = JSON.parse(readFileSync(dnsFile, 'utf8').replace(/^﻿/, ''))
  } catch {
    dns = {}
  }
  const result = { spec: 'SPEC-0-3', at: new Date().toISOString(), platform: 'win32', ...analyze(netlog, tcp, phases, dns) }
  writeFileSync(outFile, JSON.stringify(result, null, 2) + '\n', 'utf8')
  console.log(JSON.stringify(result.verdict, null, 2))
  console.log(result.verdict.ok ? 'NETCAPTURE_PASS' : 'NETCAPTURE_CHECK（看 byPhase 里的域名和连接）')
}
