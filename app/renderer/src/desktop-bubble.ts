/**
 * 桌面上人物头顶的气泡（14 号分支）：收 9 号的聊天流（CHAT_STREAM_CHANNEL 的 start / delta / restart / done），
 * 当前这一句边说边显示，说完 8 秒淡掉。用户在输入条、主窗口里说的话的回复，11 号人物先开口的问候、跟进、问进度都走这里。
 * 只在桌面页用；聊天记录本身还在主窗口的聊天面板里。
 */
import { ref } from 'vue'
import type { ChatStreamEvent, PersonaId } from '@shared/chat'

export interface Bubble {
  turnId: string
  persona: PersonaId
  text: string
  done: boolean
  /** 人物先开口的（问候、跟进、问进度） */
  proactive: boolean
}

/** 说完以后留多久 */
export const BUBBLE_HOLD_MS = 8000

export const bubble = ref<Bubble | null>(null)
/** 现在和谁聊（用户自己发的那句的回复算这个人物的） */
export const currentPersona = ref<PersonaId>('elaina')

let hideTimer: ReturnType<typeof setTimeout> | undefined

export function onBubbleStream(e: ChatStreamEvent): void {
  if (e.kind === 'reset') {
    currentPersona.value = e.persona
    bubble.value = null
    return
  }
  if (e.kind === 'start') {
    clearTimeout(hideTimer)
    bubble.value = { turnId: e.turnId, persona: e.persona ?? currentPersona.value, text: '', done: false, proactive: !!e.proactive }
    return
  }
  const b = bubble.value
  if (!b || !('turnId' in e) || e.turnId !== b.turnId) return
  if (e.kind === 'delta') b.text += e.text
  else if (e.kind === 'restart') b.text = ''
  else if (e.kind === 'done') {
    b.done = true
    if (e.message?.content && (!b.text || e.message.content.length > b.text.length)) b.text = e.message.content
    if (!b.text) {
      bubble.value = null
      return
    }
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      if (bubble.value?.turnId === b.turnId) bubble.value = null
    }, BUBBLE_HOLD_MS)
  }
}
