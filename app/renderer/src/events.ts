/**
 * 页面这一头的事件入口：订阅主进程广播的事件，记下最近一条（诊断页显示用）。
 * 以后的页面要响应事件，直接用 window.gsd.onEvent 订阅自己关心的就行。
 */
import { ref } from 'vue'
import type { AppEvent } from '@shared/events'

export const lastEvent = ref<{ event: AppEvent; receivedAt: number } | null>(null)
export const eventCount = ref(0)

export function startEventFeed(): () => void {
  return window.gsd.onEvent((event) => {
    lastEvent.value = { event, receivedAt: Date.now() }
    eventCount.value++
  })
}
