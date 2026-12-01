/**
 * ⚠️ 示例数据，不是真的。
 * 「今日安排」和聊天记录的功能还没做（排程是 4、5 号分支，聊天是 12、13 号分支），
 * 这里先照设计稿放几条，让界面有东西可看。接上真数据以后把这个文件删掉。
 */

/** 今日安排里的一项。kind 决定圆点的颜色：课 / 普通任务 / 作业 */
export interface AgendaItem {
  time: string
  title: string
  kind: 'class' | 'task' | 'homework'
}

export const SAMPLE_AGENDA: AgendaItem[] = [
  { time: '14:00', title: '数据库原理', kind: 'class' },
  { time: '16:30', title: '整理课堂笔记', kind: 'task' },
  { time: '19:30', title: '高等数学作业', kind: 'homework' },
]

export interface ChatMessage {
  /** her：人物说的；me：我说的；note：界面自己的提示，不是人物说的话 */
  from: 'her' | 'me' | 'note'
  text: string
}

export const SAMPLE_CHAT: ChatMessage[] = [
  { from: 'her', text: '今晚还有一项作业，\n我陪你一起完成。' },
  { from: 'me', text: '帮我留一小时复习。' },
]
