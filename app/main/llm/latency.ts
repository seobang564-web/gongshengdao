/**
 * 首字耗时测试（SPEC-AI-4：连续 50 次聊天请求，首字出现时间中位数 ≤ 2 秒）。
 *
 * 在应用里跑（设置 → 模型密钥，只有开发版有这个按钮）：密钥不离开 safeStorage，测试脚本和开发者都看不到。
 * 用固定的 50 句测试话（不含个人信息）+ 一份固定的合成日程快照（上下文大小接近真实），依次调 LlmClient.chat，
 * 不写聊天记录。结果只有模型名、是否切换、首字耗时、总耗时。
 * 这个文件不引用 electron。
 */
import { ELAINA, buildContext, type LatencyReport, type LatencySample } from '@shared/chat'
import type { LlmClient } from './client'

export const LATENCY_RUNS = 50
export const LATENCY_PASS_MS = 2000
/**
 * 每次最多生成多少 token。DeepSeek 的 deepseek-flash 会先「思考」，思考的 token 也算在 max_tokens 里：
 * 12-02 真测时设 80，50 次里有 3 次全花在思考上、一个字都没出（首字为空，整轮判不过）。只量首字，给够就行。
 */
export const LATENCY_MAX_TOKENS = 600

/** 合成的日程快照（课程、任务都是编的） */
export const SYNTHETIC_SNAPSHOT = [
  '【现在】2026-10-22 周四 15:58，第8周（双周）',
  '【今日课程】08:00-09:35 高等数学 A203（已上完）；10:00-11:35 计算机网络 B305（已上完）；14:00-15:35 大学物理实验 实验楼402（已上完）',
  '【今日待办】07:10-07:35 背单词（已勾选）；16:10-17:10 实验报告（第1/2段）（未开始）；19:30-20:30 实验报告（第2/2段）（未开始）',
  '【截止】实验报告 明天 18:00 截止',
  '【明天的课】08:00 大学英语；10:00 线性代数',
].join('\n')

/** 50 句测试话：日常、问日程、情绪，长短不一 */
export const LATENCY_PROMPTS: string[] = [
  '今天下午还有课吗？', '我有点累了', '实验报告什么时候截止来着', '晚上吃什么好', '明天早上第一节是什么课',
  '你在干嘛', '今天天气不错', '我刚背完单词', '高数好难', '陪我聊会儿天',
  '我是不是该先写报告', '你喜欢吃面包吗', '晚上几点开始写报告', '有点焦虑', '今天学了好多',
  '给我讲个笑话', '你去过哪些地方旅行', '我想偷个懒', '明天有什么安排', '帮我想想今晚怎么安排',
  '早上起不来怎么办', '我今天迟到了', '实验课好无聊', '你觉得我能按时写完吗', '我想出去走走',
  '晚安', '早上好', '我饿了', '这周好忙', '周末想干嘛',
  '你会魔法吗', '可以夸夸我吗', '我考试没考好', '计算机网络听不懂', '线性代数作业好多',
  '今天心情不好', '今天心情很好', '我想学做饭', '最近睡得太晚了', '要不要先休息十分钟',
  '我写完一段报告了', '你今天开心吗', '图书馆人好多', '我在食堂', '下雨了',
  '我想喝奶茶', '明天要早起', '你会一直在吗', '我有点想家', '谢谢你',
]

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, idx)]
}

export function median(sorted: number[]): number | null {
  if (!sorted.length) return null
  const m = sorted.length >> 1
  return sorted.length % 2 ? sorted[m] : Math.round((sorted[m - 1] + sorted[m]) / 2)
}

export function summarizeLatency(samples: LatencySample[], startedAt: number): Omit<LatencyReport, 'file'> {
  const ft = samples.filter((s) => s.firstTokenMs !== null).map((s) => s.firstTokenMs as number).sort((a, b) => a - b)
  const med = median(ft)
  return {
    startedAt,
    count: samples.length,
    ok: samples.filter((s) => !s.offline).length,
    switched: samples.filter((s) => s.switched).length,
    offline: samples.filter((s) => s.offline).length,
    medianFirstTokenMs: med,
    p90FirstTokenMs: percentile(ft, 90),
    maxFirstTokenMs: ft.length ? ft[ft.length - 1] : null,
    // 离线的那几次没有首字：按「没出字」算进失败，中位数只在都有首字时才算数
    pass: med !== null && ft.length === samples.length && med <= LATENCY_PASS_MS,
    samples,
  }
}

export async function runLatency(
  llm: Pick<LlmClient, 'chat'>,
  opts: { runs?: number; now?: () => number; onProgress?: (done: number, total: number, lastMs: number | null) => void; signal?: AbortSignal } = {},
): Promise<Omit<LatencyReport, 'file'>> {
  const runs = opts.runs ?? LATENCY_RUNS
  const now = opts.now ?? Date.now
  const startedAt = now()
  const samples: LatencySample[] = []
  for (let i = 0; i < runs; i++) {
    if (opts.signal?.aborted) break
    const prompt = LATENCY_PROMPTS[i % LATENCY_PROMPTS.length]
    const ctx = buildContext({ persona: ELAINA, snapshot: SYNTHETIC_SNAPSHOT, turns: [{ id: 1, role: 'user', content: prompt }] })
    const r = await llm.chat({ purpose: 'latency', messages: ctx.messages, maxTokens: LATENCY_MAX_TOKENS, signal: opts.signal })
    samples.push({
      i: i + 1,
      model: r.model,
      provider: r.provider,
      switched: r.switched,
      offline: !r.ok,
      firstTokenMs: r.firstTokenMs,
      totalMs: r.totalMs,
    })
    opts.onProgress?.(i + 1, runs, r.firstTokenMs)
  }
  return summarizeLatency(samples, startedAt)
}
