/**
 * 10 号分支的纯逻辑：用户的话里找时长（SPEC-SC-5 不能编耗时）、「嘴上答应」检测（SPEC-AI-2）、工具定义。
 */
import { describe, expect, it } from 'vitest'
import { TOOL_NAMES, TOOL_SPECS, detectFalsePromise, estimateMatches, normalizeNumbers, parseArgs, parseDurations, toolNote } from '@shared/chat'

const mins = (text: string) => parseDurations(text).map((d) => (d.lo === d.hi ? d.lo : `${d.lo}-${d.hi}`))

describe('时长解析', () => {
  it.each([
    ['高数作业大概要两个小时', [120]],
    ['要 40 分钟左右', [40]],
    ['40min 吧', [40]],
    ['1.5h', [90]],
    ['一个半小时', [90]],
    ['两个半小时能写完', [150]],
    ['半小时', [30]],
    ['半个钟头', [30]],
    ['一刻钟就够', [15]],
    ['三刻钟', [45]],
    ['1小时20分钟', [80]],
    ['一个小时二十分钟', [80]],
    ['二十五分钟', [25]],
    ['一百二十分钟', [120]],
    ['一两个小时', ['60-120']],
    ['1-2小时', ['60-120']],
    ['30到40分钟', ['30-40']],
    ['每天背单词半小时', [30]],
    ['一个钟', [60]],
    ['3h', [180]],
  ])('%s', (text, want) => {
    expect(mins(text)).toEqual(want)
  })

  it.each([
    '明天交高数作业',
    '考了90分',
    '这件事十分重要',
    '下午三点开班会',
    '大概半天吧',
    '写一会儿就行',
    '第一章到第三章',
    '12月3号截止',
  ])('没有时长：%s', (text) => {
    expect(parseDurations(text)).toEqual([])
  })

  it('中文数字换成阿拉伯数字', () => {
    expect(normalizeNumbers('二十五分钟、两个小时、一两天')).toBe('25分钟、2个小时、1~2天')
  })

  it('预计耗时要对得上用户说的', () => {
    expect(estimateMatches(120, parseDurations('两个小时'))).toBe(true)
    expect(estimateMatches(60, parseDurations('两个小时'))).toBe(false)
    expect(estimateMatches(90, parseDurations('一两个小时'))).toBe(true)
    // 「写 40 分钟，再改 20 分钟」= 60
    expect(estimateMatches(60, parseDurations('写 40 分钟，再改 20 分钟'))).toBe(true)
    // 「分三次，每次 40 分钟」= 120
    const t = '分三次写，每次 40 分钟'
    expect(estimateMatches(120, parseDurations(t), t)).toBe(true)
    expect(estimateMatches(100, parseDurations(t), t)).toBe(false)
    expect(estimateMatches(0, parseDurations('两个小时'))).toBe(false)
  })
})

describe('「嘴上答应」检测', () => {
  const none: never[] = []
  it.each([
    ['帮我加个高数作业，明天交，要两小时', '好的，已经帮你加上了！'],
    ['记一下我背完单词了', '记下了，今天的单词搞定～'],
    ['明天的高数停课了', '收到，已经帮你把明天的高数取消了。'],
    ['周五晚上七点到九点有班会', '好，班会安排上了。'],
    ['今天单词少背点吧', '行，今天减到 15 分钟了。'],
    ['帮我加个任务：英语作文，40 分钟，周日交', '没问题，已添加到你的待办里啦。'],
    ['实验报告写完了', '太好了！我把实验报告标记成完成了。'],
  ])('没调工具却说办好了：%s → %s', (user, reply) => {
    expect(detectFalsePromise({ userText: user, reply, actions: none })).toBe('no_tool')
  })

  it.each([
    ['今天好累啊', '累了就先歇一会儿吧。'],
    ['我刚吃完饭', '吃饱了就有力气写作业啦。'],
    ['帮我加个高数作业', '好呀，大概要写多久？什么时候交？'],
    ['帮我加个高数作业，明天交', '要我帮你加上吗？大概要多久？'],
    ['明天高数停课了', '那我没法直接改，你确认一下是哪一节？'],
    ['你喜欢吃什么', '面包！刚出炉的那种。'],
    ['今天有什么课', '下午还有一节物理实验，别迟到。'],
  ])('不算：%s → %s', (user, reply) => {
    expect(detectFalsePromise({ userText: user, reply, actions: none })).toBeNull()
  })

  it('调了工具、成功了：不算', () => {
    expect(detectFalsePromise({ userText: '加个作业两小时明天交', reply: '加上了，排在今晚 19:00。', actions: [{ tool: 'add_task', outcome: 'ok' }] })).toBeNull()
  })
  it('调了但没执行（缺耗时），却说加上了：tool_failed', () => {
    expect(detectFalsePromise({ userText: '加个作业明天交', reply: '好的，已经加上了。', actions: [{ tool: 'add_task', outcome: 'ask' }] })).toBe('tool_failed')
  })
  it('只调了查询，却说加上了：no_tool', () => {
    expect(detectFalsePromise({ userText: '加个作业两小时明天交', reply: '已经帮你加好了。', actions: [{ tool: 'query_schedule', outcome: 'ok' }] })).toBe('no_tool')
  })
  it('只出了待确认卡片，却说改好了：not_confirmed；说了请确认就不算', () => {
    const actions = [{ tool: 'report_course_change' as const, outcome: 'proposal' as const }]
    expect(detectFalsePromise({ userText: '明天高数停课', reply: '好的，已经帮你取消了明天的高数。', actions })).toBe('not_confirmed')
    expect(detectFalsePromise({ userText: '明天高数停课', reply: '我把调课方案放在下面了，你确认一下。', actions })).toBeNull()
  })
})

describe('工具定义', () => {
  it('6 个工具，名字、参数都在', () => {
    expect(TOOL_SPECS.map((t) => t.function.name)).toEqual([...TOOL_NAMES])
    for (const t of TOOL_SPECS) {
      expect(t.type).toBe('function')
      expect(t.function.parameters).toMatchObject({ type: 'object' })
      expect(t.function.description.length).toBeGreaterThan(10)
    }
    expect(TOOL_SPECS.find((t) => t.function.name === 'add_task')!.function.parameters).toMatchObject({ required: ['title', 'kind', 'estimate_min'] })
  })
  it('参数解析', () => {
    expect(parseArgs('{"a":1}')).toEqual({ a: 1 })
    expect(parseArgs('')).toEqual({})
    expect(parseArgs('[1]')).toBeNull()
    expect(parseArgs('{bad')).toBeNull()
  })
  it('以后上下文里的工具记录', () => {
    expect(toolNote([{ name: 'add_task', outcome: 'ok', message: '已添加「x」' }])).toContain('add_task：已添加「x」')
  })
})
