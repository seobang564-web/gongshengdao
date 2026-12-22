/**
 * 退出流程：停识别服务 → 关数据库 → 真的退出。index.ts 的 before-quit 只调这里。
 *
 * before-quit 里先拦下这一次（preventDefault），收尾完自己再调一次 app.quit()。这一次要等 before-quit 整个派发完才有用：
 * 派发途中调的会跟着一起被拦下（系统发起的退出，Promise 的 then 也算途中），应用就卡在「窗口全没了、数据库关了、
 * 进程还在」，再打开应用，出来的窗口什么都读不了。识别服务没有进程要等时（找不到 Python、程序被删掉或拦住、
 * 崩了正在等重启），停服务马上就完成，正好撞上。所以最后一步一律用 setImmediate 推到下一轮事件循环（12-22 修）。
 *
 * 不引用 electron，Vitest 直接测。
 */
export interface QuitSteps {
  /** 马上要做的：记日志、告诉看门狗这是正常退出、停定时器、关桌面窗口和托盘 */
  begin: () => void
  /** 停识别服务，最多等 2 秒（ocr-bridge.ts）；出错也照样往下走 */
  stopService: () => Promise<void>
  closeDb: () => void
  /** app.quit() */
  quit: () => void
}

/** 给 app.on('before-quit') 用的处理函数 */
export function quitHandler(steps: QuitSteps): (event: { preventDefault(): void }) => void {
  let started = false
  return (event) => {
    // 第二次进来是收尾完自己调的那次，放行
    if (started) return
    started = true
    event.preventDefault()
    steps.begin()
    void steps
      .stopService()
      .catch(() => {})
      .then(() => {
        try {
          steps.closeDb()
        } catch {
          // 已经关过了
        }
        setImmediate(steps.quit)
      })
  }
}
