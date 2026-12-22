/**
 * 退出流程（app/main/quit.ts）：识别服务在不在运行，退一次都退得掉，数据库先关好。
 * 识别服务用真的 OcrBridge（ocr-bridge.ts）：找不到命令、崩了正在等重启、正常运行三种状态。
 * 真的应用上量的数字在 evidence/home_video_quit/。
 */
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OcrBridge } from '../app/main/ocr-bridge'
import { quitHandler } from '../app/main/quit'

const FAKE = join(__dirname, 'fixtures', 'fake-service.mjs')

/**
 * 照 Electron 的脾气写的假 app：quit() 派发 before-quit，有人拦下就不退；
 * 派发途中（这次派发排上的微任务也算）再调 quit()，会跟着一起被拦下。
 */
class FakeApp {
  exited = false
  swallowed = 0
  private dispatching = false
  constructor(
    private onBeforeQuit: (event: { preventDefault(): void }) => void,
    private onExit: () => void = () => {},
  ) {}

  quit() {
    if (this.dispatching) {
      this.swallowed++
      return
    }
    this.dispatching = true
    let prevented = false
    this.onBeforeQuit({ preventDefault: () => (prevented = true) })
    // 微任务都跑完才轮到 setImmediate：这时派发才算完
    setImmediate(() => {
      this.dispatching = false
      if (prevented) return
      this.exited = true
      this.onExit()
    })
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(ok: () => boolean, ms = 5_000) {
  for (const end = Date.now() + ms; !ok(); await sleep(5)) if (Date.now() > end) throw new Error(`等了 ${ms} 毫秒还没等到`)
}

const bridges: OcrBridge[] = []
afterEach(() => Promise.all(bridges.splice(0).map((b) => b.stop())))

/** 三种状态的识别服务 */
const SERVICES: Record<string, () => Promise<OcrBridge>> = {
  '找不到 Python / 服务程序': async () => {
    const b = new OcrBridge({ command: 'gsd-no-such-python', args: [] })
    await b.start().catch(() => {})
    expect(b.status().state).toBe('stopped')
    return b
  },
  '崩了正在等重启': async () => {
    const b = new OcrBridge({ command: process.execPath, args: [FAKE, '--exit-at-start'], restartDelaysMs: [60_000] })
    void b.start().catch(() => {})
    await until(() => b.status().state === 'restarting')
    return b
  },
  '正常运行': async () => {
    const b = new OcrBridge({ command: process.execPath, args: [FAKE] })
    await b.start()
    return b
  },
}

function setup(ocr: { stop(): Promise<void> }, closeDb: () => void = () => {}) {
  const order: string[] = []
  const app: FakeApp = new FakeApp(
    quitHandler({
      begin: () => order.push('收尾'),
      stopService: () => ocr.stop().finally(() => order.push('服务停了')),
      closeDb: () => {
        order.push('关数据库')
        closeDb()
      },
      quit: () => app.quit(),
    }),
    () => order.push('退出'),
  )
  return { app, order }
}

describe('退一次就退得掉，数据库先关好', () => {
  for (const [name, start] of Object.entries(SERVICES)) {
    it(name, async () => {
      const ocr = await start()
      bridges.push(ocr)
      const { app, order } = setup(ocr)
      app.quit()
      await until(() => app.exited)
      expect(order).toEqual(['收尾', '服务停了', '关数据库', '退出'])
      expect(app.swallowed).toBe(0)
      expect(ocr.status().state).toBe('stopped')
    })
  }

  it('停服务出错、数据库已经关过：照样退', async () => {
    const { app, order } = setup({ stop: () => Promise.reject(new Error('停不掉')) }, () => {
      throw new Error('database is not open')
    })
    app.quit()
    await until(() => app.exited)
    expect(order).toEqual(['收尾', '服务停了', '关数据库', '退出'])
  })

  it('等服务停的时候又点了一次退出：不再等，直接退', async () => {
    const { app, order } = setup({ stop: () => new Promise(() => {}) })
    app.quit()
    await sleep(20)
    expect(app.exited).toBe(false)
    app.quit()
    await until(() => app.exited)
    expect(order).toEqual(['收尾', '退出'])
  })
})

describe('假 app 能重现原来的问题', () => {
  it('停完服务直接调 quit()（原来的写法）：没有服务进程时这一次被吞掉，要退第二次', async () => {
    const ocr = await SERVICES['找不到 Python / 服务程序']()
    let quitting = false
    const app: FakeApp = new FakeApp((event) => {
      if (quitting) return
      quitting = true
      event.preventDefault()
      void ocr.stop().then(() => app.quit())
    })
    app.quit()
    await sleep(50)
    expect(app).toMatchObject({ exited: false, swallowed: 1 })
    app.quit()
    await until(() => app.exited)
  })
})
