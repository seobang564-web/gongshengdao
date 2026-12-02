/**
 * 课表导入的文字规则（8 号分支）：认星期、认节次、字符纠正、一格文字 → 课程（开题 3.3、3.8）。
 * 纯函数，不需要 Python。
 */
import { describe, expect, it } from 'vitest'
import { clean, fixDigits, mergeLines, parseCell, periodLabel, stripMarkers, weekdayOf, type TextLine } from '@shared/timetable-import'

/** 造几行文字（置信度默认 0.99，从上往下排） */
function lines(...texts: (string | [string, number])[]): TextLine[] {
  return texts.map((t, i) => {
    const [text, conf] = typeof t === 'string' ? [t, 0.99] : t
    return { text, conf, box: [10, 10 + i * 30, 200, 24] }
  })
}
const pick = (texts: (string | [string, number])[]) =>
  parseCell(lines(...texts)).map(({ name, teacher, weeksText, room }) => ({ name, teacher, weeksText, room }))

describe('认星期（表头）', () => {
  it.each([
    ['星期一', 1], ['周二', 2], ['礼拜三', 3], ['四', 4], ['周五 12/05', 5], ['星期六', 6], ['周日', 7], ['星期天', 7],
    ['Mon', 1], ['Tuesday', 2], ['WED', 3], ['Thu', 4], ['Fri.', 5], ['Sat', 6], ['Sunday', 7], ['日', 7],
  ])('%s → %i', (text, day) => expect(weekdayOf(text)).toBe(day))

  it.each(['上午', '第一节', '1', '高等数学', '周次', '一二节', ''])('「%s」不是星期', (text) => expect(weekdayOf(text)).toBeNull())
})

describe('认节次（节次列）', () => {
  it.each([
    ['1', [1, 1]],
    ['第1节', [1, 1]],
    ['1-2节', [1, 2]],
    ['第1、2节', [1, 2]],
    ['第一节', [1, 1]],
    ['一二节', [1, 2]],
    ['第十一节', [11, 11]],
    ['第九十节', [9, 10]],
    ['第3节 10:00-10:45', [3, 3]],
    ['上午 1', [1, 1]],
    ['5\n14:00\n14:45', [5, 5]],
  ] as [string, [number, number]][])('%s → %j', (text, range) => expect(periodLabel(text)).toEqual(range))

  it.each(['上午', '下午', '晚上', '高等数学', '08:00-08:45', '一', '15'])('「%s」不是节次', (text) => expect(periodLabel(text)).toBeNull())
})

describe('统一写法与字符纠正（开题 3.8 难点三）', () => {
  it('全角、各种横线、OCR 把 - 认成「一」', () => {
    expect(clean('１－１６周')).toBe('1-16周')
    expect(clean('1一16周')).toBe('1-16周')
    expect(clean('B–523')).toBe('B-523')
    expect(clean('第一节')).toBe('第一节') // 前后不是数字的「一」不动
  })
  it('教室里数字位置上的 O / l 换成 0 / 1', () => {
    expect(fixDigits('A1O1')).toEqual({ text: 'A101', fixed: true })
    expect(fixDigits('B2l3')).toEqual({ text: 'B213', fixed: true })
    expect(fixDigits('教3-4O2')).toEqual({ text: '教3-402', fixed: true })
    expect(fixDigits('Lab')).toEqual({ text: 'Lab', fixed: false })
    expect(fixDigits('A101')).toEqual({ text: 'A101', fixed: false })
  })
  it('同一格的文字块合并成行（开题 3.8 难点一）', () => {
    const merged = mergeLines([
      { text: '张三', conf: 0.9, box: [150, 40, 50, 20] },
      { text: '高等数学', conf: 1, box: [10, 10, 80, 22] },
      { text: '1-16周', conf: 0.8, box: [10, 41, 60, 20] },
    ])
    expect(merged.map((l) => l.text)).toEqual(['高等数学', '1-16周 张三'])
    expect(merged[1].conf).toBeCloseTo((0.8 * 5 + 0.9 * 2) / 7, 3)
  })
})

describe('一格文字 → 课程（开题 3.3，按特征不按位置）', () => {
  it('四行：课程名 / 教师 / 周次 / 教室', () => {
    expect(pick(['高等数学A', '张三', '1-16周', 'A101'])).toEqual([{ name: '高等数学A', teacher: '张三', weeksText: '1-16周', room: 'A101' }])
  })
  it('顺序打乱也认得', () => {
    expect(pick(['线性代数', '教2-305', '(1-8,10-16周)', '李四老师'])).toEqual([
      { name: '线性代数', teacher: '李四', weeksText: '1-8,10-16周', room: '教2-305' },
    ])
  })
  it('挤在一行、用空格或符号隔开', () => {
    expect(pick(['数据结构 王五 1-16周 实验楼305'])).toEqual([{ name: '数据结构', teacher: '王五', weeksText: '1-16周', room: '实验楼305' }])
    expect(pick(['大学英语◆{第1-16周}◆赵六◆B-203'])).toEqual([{ name: '大学英语', teacher: '赵六', weeksText: '第1-16周', room: 'B-203' }])
  })
  it('粘在一起的：教室 + 人名、周次 + 教室、人名 + 周次', () => {
    expect(pick(['计算机网络', '1-16周', '体育馆董芳娜'])).toEqual([{ name: '计算机网络', teacher: '董芳娜', weeksText: '1-16周', room: '体育馆' }])
    expect(pick(['操作系统', '1-7周第二教学楼412', '张娜'])).toEqual([{ name: '操作系统', teacher: '张娜', weeksText: '1-7周', room: '第二教学楼412' }])
    expect(pick(['编译原理', '图书馆5楼报告厅吕鹏', '1-18周'])).toEqual([{ name: '编译原理', teacher: '吕鹏', weeksText: '1-18周', room: '图书馆5楼报告厅' }])
  })
  it('@ 开头的是教室（App 卡片的写法）', () => {
    expect(pick(['离散数学', '@E109', '1-16周', '罗强勇'])).toEqual([{ name: '离散数学', teacher: '罗强勇', weeksText: '1-16周', room: 'E109' }])
  })
  it('长课程名折成几行，拼回去', () => {
    expect(pick(['毛泽东思想和中国特色', '社会主义理论体系概论', '1-16周', '蒋燕', 'E320'])[0].name).toBe('毛泽东思想和中国特色社会主义理论体系概论')
    expect(pick(['马克思主义基本原理概', '论', '1-18周'])[0].name).toBe('马克思主义基本原理概论')
    // 折下来的两个字像人名，后面还有真正的老师
    expect(pick(['复变函数与积分', '变换', '黄鹏刚', '3-14周', '教1-215'])[0]).toMatchObject({ name: '复变函数与积分变换', teacher: '黄鹏刚' })
  })
  it('教室、人名被折断，接回去', () => {
    expect(pick(['概率论', '1-16周', '@图书馆2楼报', '告厅', '孙军'])[0]).toMatchObject({ room: '图书馆2楼报告厅', teacher: '孙军' })
    expect(pick(['电路分析', '1-7周', '@第三教学楼22', '0', '黄洋超'])[0]).toMatchObject({ room: '第三教学楼220', teacher: '黄洋超' })
    expect(pick(['中国近现代史纲要', '(1-16周)', '图书馆2楼报告厅许红', '燕'])[0]).toMatchObject({ room: '图书馆2楼报告厅', teacher: '许红燕' })
    expect(pick(['数据库系统原理', '(1-12周)', '第一教学楼209 许', '刚红'])[0]).toMatchObject({ room: '第一教学楼209', teacher: '许刚红' })
  })
  it('一格两组周次 → 拆成两门（单双周不同的课）', () => {
    expect(pick(['体育(三)', '1-7周 D101', '周涛辉', '思想道德与法治', '9-16周 第四教学楼512', '吴娜燕'])).toEqual([
      { name: '体育(三)', teacher: '周涛辉', weeksText: '1-7周', room: 'D101' },
      { name: '思想道德与法治', teacher: '吴娜燕', weeksText: '9-16周', room: '第四教学楼512' },
    ])
    expect(pick(['大学物理', '1-15周(单)', 'A201', '王一', '大学物理实验', '2-16周(双)', '实验楼101', '王二'])).toHaveLength(2)
  })
  it('第二组没写课程名：沿用第一组的课程名和教师', () => {
    expect(pick(['高等数学', '张三', '1-8周 A101', '10-16周 B202'])).toEqual([
      { name: '高等数学', teacher: '张三', weeksText: '1-8周', room: 'A101' },
      { name: '高等数学', teacher: '张三', weeksText: '10-16周', room: 'B202' },
    ])
  })
  it('噪声去掉：节次、学分、考核方式', () => {
    expect(pick(['软件工程', '[01-02节]', '1-16周', '学分:3', '考试', 'C302'])).toEqual([
      { name: '软件工程', teacher: '', weeksText: '1-16周', room: 'C302' },
    ])
  })
  it('短课程名（不像课程的两个字）也不会被当成老师丢掉课程名', () => {
    expect(pick(['篮球', '1-16周', '体育馆'])).toEqual([{ name: '篮球', teacher: '', weeksText: '1-16周', room: '体育馆' }])
    expect(pick(['高数', '陈七', '1-16周'])).toEqual([{ name: '高数', teacher: '陈七', weeksText: '1-16周', room: '' }])
  })
  it('周次里的 l / O 纠正后再解析', () => {
    expect(pick(['线性代数', 'l-16周', 'A1O1'])).toEqual([{ name: '线性代数', teacher: '', weeksText: '1-16周', room: 'A101' }])
    expect(parseCell(lines('线性代数', 'A1O1'))[0].fixes[0]).toMatch(/A1O1.*A101/)
  })
  it('没有周次：周次留空（核对页会标黄）', () => {
    expect(pick(['形势与政策', '王老师', 'D501'])).toEqual([{ name: '形势与政策', teacher: '王', weeksText: '', room: 'D501' }])
  })
  it('字段置信度取组成它的几行里最低的', () => {
    const [c] = parseCell(lines(['高等数学', 0.97], ['张三', 0.72], ['1-16周', 0.99], ['A101', 0.6]))
    expect(c.conf).toEqual({ name: 0.97, teacher: 0.72, weeksText: 0.99, room: 0.6 })
  })
  it('格子里写的「1-2节」记下来定节次（不当成字段）；一格两门各记各的', () => {
    const r = parseCell(lines('网络攻击与防御-01', '2-18周(双) 1-2节', '力行楼3401', '刘璟'))
    expect(r.map((c) => [c.name, c.weeksText, c.room, c.teacher, c.periods])).toEqual([['网络攻击与防御', '2-18周(双)', '力行楼3401', '刘璟', [1, 2]]])
    const two = parseCell(lines('实训-03', '2-18周(双) 7-8节', '软件学院1329', '宋冰冰', '攻防-01', '1-17周(单) 7-8节', '力行楼3401', '刘璟'))
    expect(two.map((c) => [c.name, c.periods])).toEqual([['实训', [7, 8]], ['攻防', [7, 8]]])
    expect(parseCell(lines('形势与政策', '6-8周(双)5-8节', 'A101'))[0].periods).toEqual([5, 8])
    expect(parseCell(lines('高数', '1-16周', 'A101'))[0].periods).toBeNull()
  })
  it('课程名末尾的教学班号去掉', () => {
    expect(pick(['网络空间安全的数学基础-01', '1-18周'])[0].name).toBe('网络空间安全的数学基础')
    expect(pick(['形势与政策(5)-22', '6-8周(双)'])[0].name).toBe('形势与政策(5)')
    expect(pick(['大学英语Ⅲ', '1-16周'])[0].name).toBe('大学英语III') // 全角罗马数字统一成半角
    expect(pick(['C语言程序设计', '1-16周'])[0].name).toBe('C语言程序设计')
  })
  it('金智教务的写法：「周次,星期N,节次,教室」一行、折行折在半截（用户 12-02 的课表；这里的课程名、老师、教室都是编的）', () => {
    const one = (...t: string[]) => parseCell(lines(...t)).map(({ name, teacher, weeksText, room, periods, weekday }) => ({ name, teacher, weeksText, room, periods, weekday }))
    // 「…,1-2」+「节,…」：节次折断
    expect(one('本高等代数', '[01]', '张三', '2-18周(双),星期1,1-2', '节,明德楼3401')).toEqual([
      { name: '本高等代数', teacher: '张三', weeksText: '2-18周(双)', room: '明德楼3401', periods: [1, 2], weekday: 1 },
    ])
    // 「…,9-」+「10节,…」
    expect(one('本数据结构[02]', '李四', '2-18周(双),星期4,9-', '10节,明德楼2406')[0]).toMatchObject({ weeksText: '2-18周(双)', room: '明德楼2406', periods: [9, 10], weekday: 4 })
    // 逗号结尾折行、教室的括号折到下一行
    expect(one('本软件工程', '开发[02]', '王五', '1-18周,星期3,1-2节,', '明德楼1203(大阶梯', '教室)')[0]).toMatchObject({
      name: '本软件工程开发',
      room: '明德楼1203(大阶梯教室)',
      periods: [1, 2],
      weekday: 3,
    })
    // 「(5) [46]」：期数留着，班号去掉
    expect(one('本形势与政策', '(5) [46]', '赵六', '6-8周(双),星期5,5-8', '节,明德楼4107')[0]).toMatchObject({ name: '本形势与政策(5)', periods: [5, 8], weekday: 5 })
  })
  it('课程名前的标记字「本」：整张表一半以上都有才去；带括号的总是去', () => {
    const names = (...n: string[]) => stripMarkers(n.map((name) => ({ name }))).map((d) => d.name)
    expect(names('本高等代数', '本数据结构', '本)软件工程', '专业综合能力提升')).toEqual(['高等代数', '数据结构', '软件工程', '专业综合能力提升'])
    expect(names('本草学', '高等数学', '大学英语')).toEqual(['本草学', '高等数学', '大学英语'])
    expect(names('(本)本草学', '高等数学', '大学英语')).toEqual(['本草学', '高等数学', '大学英语'])
  })
  it('空格子 → 没有课', () => {
    expect(parseCell([])).toEqual([])
    expect(parseCell(lines(' '))).toEqual([])
  })
})
