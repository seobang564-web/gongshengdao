/**
 * 桌面头顶气泡（14 号，app/renderer/src/desktop-bubble.ts）：收聊天流，边说边显示，说完 8 秒消失；换人物、重说、清空。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const load = async () => import('../app/renderer/src/desktop-bubble')

describe('头顶气泡', () => {
  afterEach(() => vi.useRealTimers())

  it('start → delta 拼起来 → done 后 8 秒消失', async () => {
    vi.useFakeTimers()
    const { bubble, onBubbleStream, BUBBLE_HOLD_MS } = await load()
    onBubbleStream({ kind: 'start', turnId: 't1', persona: 'elaina' })
    onBubbleStream({ kind: 'delta', turnId: 't1', text: '今天' })
    onBubbleStream({ kind: 'delta', turnId: 't1', text: '辛苦了' })
    onBubbleStream({ kind: 'delta', turnId: 'other', text: '不是这一句' })
    expect(bubble.value).toMatchObject({ text: '今天辛苦了', done: false, persona: 'elaina', proactive: false })
    onBubbleStream({ kind: 'done', turnId: 't1', message: null, switched: false, offline: null, stopped: false })
    expect(bubble.value?.done).toBe(true)
    vi.advanceTimersByTime(BUBBLE_HOLD_MS - 1)
    expect(bubble.value).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(bubble.value).toBeNull()
  })

  it('重说（restart）清空；新一句顶掉旧的，旧的计时不会把新的关掉', async () => {
    vi.useFakeTimers()
    const { bubble, onBubbleStream } = await load()
    onBubbleStream({ kind: 'start', turnId: 'a', proactive: 'greeting', persona: 'teacher' })
    onBubbleStream({ kind: 'delta', turnId: 'a', text: '早' })
    onBubbleStream({ kind: 'restart', turnId: 'a', provider: 'qwen' })
    expect(bubble.value?.text).toBe('')
    onBubbleStream({ kind: 'delta', turnId: 'a', text: '早上好' })
    onBubbleStream({ kind: 'done', turnId: 'a', message: null, switched: true, offline: null, stopped: false })
    expect(bubble.value).toMatchObject({ persona: 'teacher', proactive: true, text: '早上好' })
    vi.advanceTimersByTime(3000)
    onBubbleStream({ kind: 'start', turnId: 'b', persona: 'elaina' })
    vi.advanceTimersByTime(6000)
    expect(bubble.value?.turnId).toBe('b')
  })

  it('什么都没说就结束：不留空气泡；删除全部记忆（reset）：清掉、换人物', async () => {
    const { bubble, currentPersona, onBubbleStream } = await load()
    onBubbleStream({ kind: 'start', turnId: 'c' })
    onBubbleStream({ kind: 'done', turnId: 'c', message: null, switched: false, offline: null, stopped: true })
    expect(bubble.value).toBeNull()
    onBubbleStream({ kind: 'start', turnId: 'd' })
    onBubbleStream({ kind: 'reset', persona: 'teacher' })
    expect(bubble.value).toBeNull()
    expect(currentPersona.value).toBe('teacher')
  })
})
