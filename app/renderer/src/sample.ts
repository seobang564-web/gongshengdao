/**
 * ⚠️ 示例数据，不是真的。
 * 聊天记录的功能还没做（12、13 号分支），这里先照设计稿放几条，让界面有东西可看。接上真数据以后把这个文件删掉。
 * 今日安排里的课和任务已经是真的了（2、4、5 号分支）。
 */

export interface ChatMessage {
  /** her：人物说的；me：我说的；note：界面自己的提示，不是人物说的话 */
  from: 'her' | 'me' | 'note'
  text: string
}

export const SAMPLE_CHAT: ChatMessage[] = [
  { from: 'her', text: '今晚还有一项作业，\n我陪你一起完成。' },
  { from: 'me', text: '帮我留一小时复习。' },
]
