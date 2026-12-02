/**
 * 多模态模型（通义千问 VL）的固定输出格式和转换。8 号只定格式；真正调用模型在 9 号（模型调用层、密钥都在那边）。
 *
 * 9 号要做的：主进程 ImportService.setVlm(fn)，fn(imagePath) 把图片发给模型，要求它只输出下面这个 JSON：
 *   {"courses": [{"name": "高等数学A", "teacher": "张三", "weekday": 1, "startPeriod": 1, "endPeriod": 2,
 *                 "weeks": "1-16周", "room": "A101"}]}
 *   weekday 1 = 周一 … 7 = 周日；weeks 照课表原样写（单双周带上「(单)」「(双)」）；没有的字段给空字符串。
 * 返回值交给 parseVlmJson 检查，过了检查的结果用来 AI 核验（crosscheck.ts），或者在本地和聚类都失败时直接当草稿（source = 'vlm'）。
 */
import { makeDraft, renumber } from './draft'
import { clean } from './text'
import type { Draft } from './types'

/** 模型输出里的一门课（已检查过） */
export interface VlmCourse {
  name: string
  teacher: string
  weekday: number
  startPeriod: number
  endPeriod: number
  weeksText: string
  room: string
}

/** 给模型的提示词（9 号直接用；改格式要连这里和 parseVlmJson 一起改） */
export const VLM_PROMPT = [
  '这是一张大学课程表的图片。请逐个读出表里的每一门课，只输出 JSON，不要任何别的文字：',
  '{"courses":[{"name":"课程名","teacher":"教师","weekday":1,"startPeriod":1,"endPeriod":2,"weeks":"1-16周","room":"教室"}]}',
  'weekday：1=星期一 … 7=星期日；startPeriod / endPeriod：第几节到第几节；weeks：照表上原样写（单双周写上「单」「双」）；',
  '一个格子里有两门课（比如单双周不同）就输出两条；看不清的字段给空字符串，不要猜。',
].join('\n')

export type VlmParse = { ok: true; courses: VlmCourse[] } | { ok: false; error: string }

const str = (v: unknown) => (typeof v === 'string' ? clean(v) : typeof v === 'number' ? String(v) : '')
const int = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : NaN)

/** 检查模型的输出：可以是字符串（会去掉 ```json 包裹）或已经解析好的对象；不合格的条目丢掉，全都不合格算失败 */
export function parseVlmJson(raw: unknown, periodCount = 14): VlmParse {
  let data = raw
  if (typeof raw === 'string') {
    const text = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim()
    try {
      data = JSON.parse(text)
    } catch {
      return { ok: false, error: '模型输出的不是 JSON' }
    }
  }
  const list = (data as { courses?: unknown })?.courses
  if (!Array.isArray(list)) return { ok: false, error: '模型输出里没有 courses 列表' }
  const courses: VlmCourse[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const c: VlmCourse = {
      name: str(o.name),
      teacher: str(o.teacher),
      weekday: int(o.weekday),
      startPeriod: int(o.startPeriod),
      endPeriod: int(o.endPeriod ?? o.startPeriod),
      weeksText: str(o.weeks ?? o.weeksText),
      room: str(o.room),
    }
    if (!c.name) continue
    if (!(c.weekday >= 1 && c.weekday <= 7)) continue
    if (!(c.startPeriod >= 1 && c.endPeriod >= c.startPeriod && c.endPeriod <= periodCount)) continue
    courses.push(c)
  }
  if (!courses.length && list.length) return { ok: false, error: '模型输出的课程都不合格（缺课程名、星期或节次）' }
  return { ok: true, courses }
}

/** 模型的结果直接当草稿（本地识别和聚类都失败时）：没有坐标、没有置信度 */
export function fromVlm(courses: VlmCourse[]): Draft[] {
  return renumber(
    courses.map((c) =>
      makeDraft('', 'vlm', c, { weekday: c.weekday, startPeriod: c.startPeriod, endPeriod: c.endPeriod, box: null }),
    ),
  ).map((d) => ({ ...d, ai: { status: 'ai_only' as const } }))
}
