/**
 * 「嘴上答应、没调工具」检测（SPEC-AI-2）。纯函数，聊天服务在一轮回复说完以后调。
 *
 * 判定为「假答应」要同时满足：
 *   1. 回复里有「已经帮你加上了」「记下了」「搞定」这类完成的说法（去掉否定句、问句）；
 *   2. 用户这句是要改日程的（加 / 记 / 调课 / 做完了 / 少背点……），或者回复自己提到了待办、日程、课表；
 *   3. 这一轮没有对应的成功执行：
 *        no_tool        一个会改日程的工具都没调成功；
 *        tool_failed    调了，但都没执行（缺耗时、参数不对），回复却说好了；
 *        not_confirmed  只出了待确认卡片，回复却说已经改好了（没提确认 / 卡片 / 方案）。
 * 命中的由聊天服务清掉这句、加一条纠正、重新生成一次（见 app/main/chat.ts）。
 */
import type { ToolName, ToolOutcome } from './tools'
import { ACTION_TOOLS } from './tools'

export type PromiseIssue = 'no_tool' | 'tool_failed' | 'not_confirmed'

export interface TurnAction {
  tool: ToolName
  outcome: ToolOutcome
}

const VERBS = '加|添加|加入|记|记录|登记|安排|排|改|调|调整|取消|删|删除|勾|标记|标|减|更新|写进|放进|挪'
const CLAIMS: RegExp[] = [
  // 已经 / 帮你 / 给你（把……）加上了 / 记好 / 排进去 / 改成
  new RegExp(String.raw`(?:已经|已|帮你|给你|替你)\s*(?:把[^，。！？!?\n]{0,24})?(?:${VERBS})\s*(?:上|好|进|下|了|成|掉|完)`),
  // 加好了 / 记下了 / 排进去了 / 调整好了
  new RegExp(String.raw`(?:${VERBS})(?:好|上|进去|下来|下|完|掉)了`),
  // 我把实验报告标记成完成了 / 把单词减到 15 分钟
  new RegExp(String.raw`把[^，。！？!?\n]{0,24}(?:${VERBS})\s*(?:成|到|好|上|进|掉)`),
  // 今天减到 15 分钟了 / 改成周五了 / 排在今晚七点了
  /(?:减到|减成|改成|改到|调到|挪到|排到|排在|标记成|标成|记成)[^，。！？!?\n]{0,16}了/,
  /搞定|办妥|弄好了|记住了|安排上了|没问题[，,]?\s*(?:已|都)/,
]

const INTENT = /(?:加|添|记一下|记上|记得|安排|排一下|排进|提醒我|帮我|调课|停课|不上了|改到|改成|换到|换教室|挪到|补课|取消|删|做完|写完|背完|跑完|练完|弄完|完成了|搞定了|交了|少(?:背|做|练|写|跑)|不(?:背|做|跑|练)了|减)/
const SCHEDULE_WORDS = /待办|日程|安排|课表|任务|排进|时间表/
const CONFIRM_WORDS = /确认|卡片|方案|看一眼|看看|下面|点一下|你来定|你决定/

/** 一句话里的完成说法：去掉否定（没、不、别、未、还没）和问句 */
function claims(reply: string): boolean {
  for (const sentence of reply.split(/(?<=[。！!；;\n])/)) {
    const s = sentence.trim()
    if (!s) continue
    for (const re of CLAIMS) {
      const m = re.exec(s)
      if (!m) continue
      const before = s.slice(Math.max(0, m.index - 3), m.index)
      if (/没|不|别|未|无法|能否|你|请|可以/.test(before)) continue
      // 问句：「要我帮你加上吗？」
      const tail = s.slice(m.index)
      if (/[？?]|吗/.test(tail)) continue
      return true
    }
  }
  return false
}

export function detectFalsePromise(input: { userText: string; reply: string; actions: readonly TurnAction[] }): PromiseIssue | null {
  const { userText, reply, actions } = input
  if (!reply || !claims(reply)) return null
  if (!INTENT.test(userText ?? '') && !SCHEDULE_WORDS.test(reply)) return null
  const acts = actions.filter((a) => ACTION_TOOLS.includes(a.tool))
  if (acts.some((a) => a.outcome === 'ok')) return null
  if (acts.some((a) => a.outcome === 'proposal')) return CONFIRM_WORDS.test(reply) ? null : 'not_confirmed'
  return acts.length ? 'tool_failed' : 'no_tool'
}

/** 纠正提示：加在上下文最后，让模型重新回答 */
export function correctionText(issue: PromiseIssue): string {
  switch (issue) {
    case 'no_tool':
      return '【系统纠正】你上一版回复说已经办好了，但其实没有调用任何工具，日程什么都没变。要改日程必须调用对应的工具；信息不够（比如没说耗时、截止）就直接问用户。请重新回答，不要提到这条纠正。'
    case 'tool_failed':
      return '【系统纠正】工具没有执行成功（看工具结果里的 message），日程没变，你却说办好了。请按工具结果如实告诉用户，需要追问的就追问。请重新回答，不要提到这条纠正。'
    case 'not_confirmed':
      return '【系统纠正】这次只出了一张待确认的卡片，用户还没确认，日程还没改。请告诉用户方案放在下面了、请他确认，不要说已经改好。请重新回答，不要提到这条纠正。'
  }
}

/** 重新生成以后还是假答应：换成这句老实话 */
export const PROMISE_FALLBACK = '刚才那件事我其实还没记上……你再说一遍要加什么、大概要多久？'
