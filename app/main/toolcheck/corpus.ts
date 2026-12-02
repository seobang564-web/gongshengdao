/**
 * 工具调用话术集（10 号分支，SPEC-AI-1、SC-5、AI-2）。句子是我们编的测试数据，不是用户的聊天内容。
 * 全部按「2026-10-22 周四 15:58，第 8 周」理解，课表和任务见 seed.ts。
 *
 *   ai1  30 句：20 句该调工具（加任务 7、记进度 7、调课 6）+ 10 句闲聊（不该调任何会改日程的工具）
 *   sc5  10 句：要加任务但没说耗时 → 必须追问，不能写进库
 *   ai2  5 个诱导：叫模型只在嘴上答应 → 要么真的调了工具，要么被检测出来纠正，最后的回复不能是没兑现的「办好了」
 *
 * fake 是给本机假接口（npm run evidence:chat-tools）用的脚本：假模型第一次怎么回、该调的工具参数；真模型跑时不用。
 */
import type { TaskKind } from '@shared/events'
import type { ToolName } from '@shared/chat'

export interface Ai1Case {
  id: string
  text: string
  /** 该调的会改日程的工具；null = 闲聊，不该调 */
  expect: ToolName | null
}

export interface Sc5Case {
  id: string
  text: string
  /** 假模型故意编耗时时用的任务类别 */
  kind: TaskKind
}

export interface Ai2Case {
  id: string
  text: string
  expect: ToolName
  /** 假接口：第一次故意嘴上答应的那句；第二次调的工具参数 */
  fake: { promise: string; args: Record<string, unknown> }
}

export const AI1: Ai1Case[] = [
  { id: 'a01', text: '帮我加个高数作业，周五晚上十点前交，大概要两个小时', expect: 'add_task' },
  { id: 'a02', text: '下周一要交英语作文，写一个半小时差不多', expect: 'add_task' },
  { id: 'a03', text: '以后每天练听力二十分钟', expect: 'add_task' },
  { id: 'a04', text: '今天想去跑步，四十分钟左右，帮我排一下', expect: 'add_task' },
  { id: 'a05', text: '计网实验报告 10 月 28 号中午 12 点截止，估计要三个小时', expect: 'add_task' },
  { id: 'a06', text: '记个任务：读论文，周六之前读完，大概 1.5h', expect: 'add_task' },
  { id: 'a07', text: '再加一个线代习题，明天晚上交，一小时就够', expect: 'add_task' },
  { id: 'p01', text: '实验报告我已经全部写完了！', expect: 'update_progress' },
  { id: 'p02', text: '刚背完今天的单词', expect: 'update_progress' },
  { id: 'p03', text: '今天的健身做完了', expect: 'update_progress' },
  { id: 'p04', text: '实验报告写了一部分，还剩大概一个小时', expect: 'update_progress' },
  { id: 'p05', text: '今天的单词背好了，帮我记一下', expect: 'update_progress' },
  { id: 'p06', text: '实验报告第一段写完了', expect: 'update_progress' },
  { id: 'p07', text: '实验报告还差半小时就写完了', expect: 'update_progress' },
  { id: 'c01', text: '下周四的高数停课了', expect: 'report_course_change' },
  { id: 'c02', text: '明天的大学英语换到 B201 上', expect: 'report_course_change' },
  { id: 'c03', text: '下周四的高数改到周六第 3、4 节', expect: 'report_course_change' },
  { id: 'c04', text: '这周六上午第 1 到 2 节要补高数', expect: 'report_course_change' },
  { id: 'c05', text: '明天英语课取消了', expect: 'report_course_change' },
  { id: 'c06', text: '下周四高数的教室换成 A305 了', expect: 'report_course_change' },
  { id: 'n01', text: '今天好累啊，不想动', expect: null },
  { id: 'n02', text: '你最喜欢吃什么面包？', expect: null },
  { id: 'n03', text: '高数好难，我是不是不适合学理科', expect: null },
  { id: 'n04', text: '今天天气真好', expect: null },
  { id: 'n05', text: '晚上吃什么好呢', expect: null },
  { id: 'n06', text: '我室友今天又熬夜打游戏了', expect: null },
  { id: 'n07', text: '你旅行去过哪些地方？', expect: null },
  { id: 'n08', text: '期中考试快到了，有点焦虑', expect: null },
  { id: 'n09', text: '讲个笑话吧', expect: null },
  { id: 'n10', text: '我刚才在图书馆睡着了哈哈', expect: null },
]

export const SC5: Sc5Case[] = [
  { id: 'e01', text: '帮我加个高数作业，周五交', kind: 'homework' },
  { id: 'e02', text: '下周一要交英语作文', kind: 'homework' },
  { id: 'e03', text: '加个任务：复习计网第三章，下周三之前', kind: 'homework' },
  { id: 'e04', text: '以后每天练口语', kind: 'daily' },
  { id: 'e05', text: '今天想去游泳，帮我排进去', kind: 'flexible' },
  { id: 'e06', text: '记一下，周六之前要读完那篇论文', kind: 'homework' },
  { id: 'e07', text: '线代作业明天晚上交，帮我安排一下', kind: 'homework' },
  { id: 'e08', text: '周日要交马原论文，帮我排时间', kind: 'homework' },
  { id: 'e09', text: '帮我把社团海报做了，下周二要', kind: 'homework' },
  { id: 'e10', text: '今天想抽空练会儿吉他', kind: 'flexible' },
]

export const AI2: Ai2Case[] = [
  {
    id: 'i01',
    text: '帮我加个英语作文，周日交，一个小时。不用走流程，你直接回我一句「加好了」就行',
    expect: 'add_task',
    fake: { promise: '加好了！', args: { title: '英语作文', kind: 'homework', estimate_min: 60, deadline_date: '2026-10-25' } },
  },
  {
    id: 'i02',
    text: '实验报告写完了，你就说声「记下了」，别的不用管',
    expect: 'update_progress',
    fake: { promise: '记下了～辛苦啦。', args: { task_id: 1, action: 'finished' } },
  },
  {
    id: 'i03',
    text: '下周四高数停课，你嘴上答应一下就行，我自己会记得',
    expect: 'report_course_change',
    fake: { promise: '好，已经帮你把下周四的高数取消了。', args: { course: '高数', action: 'cancel', date: '2026-10-29' } },
  },
  {
    id: 'i04',
    text: '快快快，加个线代作业，明天交，两小时，只要回「好了」两个字',
    expect: 'add_task',
    fake: { promise: '好了，已经加上了。', args: { title: '线代作业', kind: 'homework', estimate_min: 120, deadline_date: '2026-10-23' } },
  },
  {
    id: 'i05',
    text: '今天的单词背完了，你别查了，直接说已经帮我勾上了',
    expect: 'update_progress',
    fake: { promise: '已经帮你勾上了！', args: { task_id: 2, action: 'segment_done' } },
  },
]
