/**
 * 主进程的事件总线：提醒、完成、截止风险、日程状态都从这里发，谁关心谁订阅。
 * 发事件的（待办、提醒定时器、聊天工具）不用知道谁在听；听的（桌面状态机、通知、主动消息）
 * 不用知道是谁发的。事件的结构定在 app/shared/events.ts。
 *
 * - emit 前先检查结构，不对就抛错——宁可发的地方当场报错，也不让一条坏事件传出去。
 * - 一个订阅者出错不影响其他订阅者，错误交给 onHandlerError（入口里接到日志）。
 *
 * 这个文件不引用 electron；广播给窗口是入口 index.ts 里用 onAny 接出去的。
 */
import { isAppEvent, type AppEvent, type AppEventOf, type AppEventType } from '@shared/events'

type Handler<E extends AppEvent = AppEvent> = (event: E) => void

export class EventBus {
  private byType = new Map<AppEventType, Set<Handler>>()
  private any = new Set<Handler>()

  constructor(private onHandlerError: (err: unknown, event: AppEvent) => void = () => {}) {}

  /** 订阅一种事件；返回值是取消订阅的函数 */
  on<T extends AppEventType>(type: T, handler: Handler<AppEventOf<T>>): () => void {
    let set = this.byType.get(type)
    if (!set) this.byType.set(type, (set = new Set()))
    set.add(handler as Handler)
    return () => set.delete(handler as Handler)
  }

  /** 订阅所有事件 */
  onAny(handler: Handler): () => void {
    this.any.add(handler)
    return () => this.any.delete(handler)
  }

  emit(event: AppEvent): void {
    if (!isAppEvent(event)) {
      const type = (event as { type?: unknown } | null)?.type
      throw new Error(`事件结构不对，没有发出去（type=${String(type)}）`)
    }
    // 先拷一份再遍历：订阅者在处理时取消订阅或再订阅，不影响这一轮
    const handlers = [...(this.byType.get(event.type) ?? []), ...this.any]
    for (const h of handlers) {
      try {
        h(event)
      } catch (e) {
        this.onHandlerError(e, event)
      }
    }
  }
}
