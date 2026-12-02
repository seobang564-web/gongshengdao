/**
 * 页面这一头的聊天状态（9 号分支）：右边的聊天面板用。
 * 记录在主进程（chat_message 表，只在本机）；发一句走 chat:send，回复从 onChatStream 一段段来，逐字追加到最后一个气泡。
 *   delta    追加
 *   restart  主模型答到一半断了、换通义千问从头答：清掉已经显示的字
 *   done     定稿：换成库里存的那一条；换了模型 / 离线 / 停止的在气泡下面写一行小字
 *   changed  主进程里改了待办 / 课表（10 号：聊天工具、卡片按钮）：重读
 * 10 号：回复下面可以有卡片（结果卡可撤销、待确认卡三个按钮），按钮走 chat:card，主进程处理完换成新的卡片。
 * 11 号：
 *   start（带 proactive）  人物先开口：页面没发过这一轮，自己开一个气泡
 *   reset                  切换了对话对象 / 删除了全部记忆：换人、重读记录
 *   changed: reminders     提醒的话被人物改写了：提醒条重读
 */
import { computed, ref } from 'vue'
import { PERSONAS, type CardAction, type ChatCardView, type ChatMessageView, type ChatStreamEvent, type OfflineReason, type PersonaId } from '@shared/chat'
import type { ProactiveKind } from '@shared/proactive'
import { reloadReminders } from './reminders'
import { errorText, reloadTimetable } from './timetable'
import { reloadTodo } from './todo'

export interface UiMessage {
  /** 列表的 key：库里的用 id，还没存好的用临时的 */
  key: string
  id: number | null
  from: 'me' | 'her' | 'note'
  text: string
  /** 正在一个字一个字地出来 */
  streaming?: boolean
  /** 气泡下面的小字（换了模型、离线原因、已停止） */
  hint?: string
  /** 离线时给「去设置填密钥」的链接 */
  needKey?: boolean
  /** 这句回复下面的卡片（10 号） */
  cards?: ChatCardView[]
  /** 人物先开口的（11 号） */
  proactive?: ProactiveKind
}

const PAGE = 50

export const messages = ref<UiMessage[]>([])
export const loaded = ref(false)
export const hasMore = ref(true)
/** 正在回的那一轮；null = 没在回，可以发 */
export const turnId = ref<string | null>(null)
export const chatError = ref<string | null>(null)
/** 当前对话对象（11 号）；切换走 switchPersona */
export const persona = ref<PersonaId>('elaina')
export const personaCard = computed(() => PERSONAS[persona.value])

export const OFFLINE_HINT: Record<OfflineReason, string> = {
  no_key: '还没填模型密钥，这是离线回复',
  unreachable: '两个模型都没连上（网络或服务出错），这是离线回复；课表和待办不受影响',
}

function fromView(m: ChatMessageView): UiMessage {
  const ui: UiMessage = { key: `m${m.id}`, id: m.id, from: m.role === 'user' ? 'me' : 'her', text: m.content }
  if (m.cards?.length) ui.cards = m.cards
  if (m.proactive) ui.proactive = m.proactive
  if (m.status === 'offline' || m.status === 'error') ui.hint = '离线回复'
  if (m.status === 'stopped') ui.hint = '已停止'
  return ui
}

let started = false
let tmp = 0
/** chat:send 还没返回 turnId 时就到了的流（没填密钥时离线回复几乎是立刻的）：先存着，拿到 turnId 再补上 */
let early: ChatStreamEvent[] = []

function onStream(e: ChatStreamEvent): void {
  if (e.kind === 'latency' || e.kind === 'toolcheck' || e.kind === 'memcheck') return
  if (e.kind === 'changed') {
    if (e.scopes.includes('timetable')) void reloadTimetable()
    if (e.scopes.includes('todo')) void reloadTodo()
    if (e.scopes.includes('reminders')) void reloadReminders()
    return
  }
  if (e.kind === 'reset') {
    persona.value = e.persona
    turnId.value = null
    void reloadHistory()
    return
  }
  // 人物先开口：没有在回的就开一个气泡接住（页面正要发的那句会被主进程以「正在说」拒绝）
  if (e.kind === 'start' && e.proactive && turnId.value === null) {
    if (e.persona && e.persona !== persona.value) return
    turnId.value = e.turnId
    messages.value.push({ key: `t${++tmp}`, id: null, from: 'her', text: '', streaming: true, proactive: e.proactive })
    return
  }
  if (e.turnId !== turnId.value) {
    if (early.length < 2000) early.push(e)
    return
  }
  const last = messages.value[messages.value.length - 1]
  const bubble = last && last.streaming ? last : null
  if (e.kind === 'start') return
  if (e.kind === 'delta') {
    if (bubble) bubble.text += e.text
    return
  }
  if (e.kind === 'restart') {
    if (bubble) {
      bubble.text = ''
      if (e.reason !== 'regenerate') bubble.hint = '主模型没响应，换通义千问重新回答'
    }
    return
  }
  // done
  if (bubble) {
    if (e.message) {
      Object.assign(bubble, fromView(e.message), { streaming: false })
      if (e.offline) {
        bubble.hint = OFFLINE_HINT[e.offline]
        bubble.needKey = e.offline === 'no_key'
      } else if (e.switched) bubble.hint = '主模型没响应，这句是通义千问回的'
      else if (e.stopped) bubble.hint = '已停止'
    } else {
      // 停止时一个字都没说：去掉空气泡
      messages.value.splice(messages.value.indexOf(bubble), 1)
    }
  }
  turnId.value = null
}

async function reloadHistory(): Promise<void> {
  try {
    const list = await window.gsd.invoke('chat:history', { limit: PAGE })
    messages.value = list.map(fromView)
    hasMore.value = list.length === PAGE
    chatError.value = null
  } catch (e) {
    chatError.value = errorText(e)
  } finally {
    loaded.value = true
  }
}

/** 第一次打开面板时调：订阅流、读当前人物和最新的记录 */
export async function initChat(): Promise<void> {
  if (started) return
  started = true
  window.gsd.onChatStream(onStream)
  try {
    persona.value = (await window.gsd.invoke('persona:get')).current
  } catch {
    // 读不到就先按伊蕾娜
  }
  await reloadHistory()
}

/** 切换对话对象（回复中不能切）；主进程切好后推 reset，页面重读 */
export async function switchPersona(id: PersonaId): Promise<void> {
  if (id === persona.value || turnId.value) return
  try {
    await window.gsd.invoke('persona:set', id)
    chatError.value = null
  } catch (e) {
    chatError.value = errorText(e)
  }
}

/** 往上翻：再读更早的一页；返回读到了几条 */
export async function loadOlder(): Promise<number> {
  const first = messages.value.find((m) => m.id !== null)
  if (!hasMore.value || !first) return 0
  const list = await window.gsd.invoke('chat:history', { before: first.id!, limit: PAGE })
  messages.value = [...list.map(fromView), ...messages.value]
  hasMore.value = list.length === PAGE
  return list.length
}

export async function sendChat(text: string): Promise<boolean> {
  const t = text.trim()
  if (!t || turnId.value) return false
  try {
    early = []
    const r = await window.gsd.invoke('chat:send', t)
    turnId.value = r.turnId
    messages.value.push(fromView(r.message))
    messages.value.push({ key: `t${++tmp}`, id: null, from: 'her', text: '', streaming: true })
    chatError.value = null
    const mine = early.filter((x) => 'turnId' in x && x.turnId === r.turnId)
    early = []
    for (const x of mine) onStream(x)
    return true
  } catch (e) {
    chatError.value = errorText(e)
    return false
  }
}

export async function stopChat(): Promise<void> {
  if (turnId.value) await window.gsd.invoke('chat:stop', turnId.value)
}

/** 卡片按钮的出错提示（卡片 id → 一句话） */
export const cardErrors = ref<Record<number, string>>({})

/** 点卡片上的按钮：确认调整 / 暂不调整 / 放弃 / 撤销；主进程处理完把卡片换成新的样子 */
export async function cardAction(cardId: number, action: CardAction): Promise<void> {
  try {
    const r = await window.gsd.invoke('chat:card', cardId, action)
    for (const m of messages.value) {
      const i = m.cards?.findIndex((c) => c.id === cardId) ?? -1
      if (i >= 0) m.cards!.splice(i, 1, r.card)
    }
    const next = { ...cardErrors.value }
    if (r.error) next[cardId] = r.error
    else delete next[cardId]
    cardErrors.value = next
  } catch (e) {
    cardErrors.value = { ...cardErrors.value, [cardId]: errorText(e) }
  }
}

/** 还没有记录时显示的开场白（不存库，不发给模型） */
export const greeting = computed(() => personaCard.value.greeting)
