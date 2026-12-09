/**
 * 看门狗（12 号分支，2026-12-04 Windows 实测后加的）：资源管理器重启时会销毁壁纸层，嵌在里面的 Electron 窗口跟着被
 * 外部销毁，Chromium 在窗口过程里直接崩掉（0xc000041d，我们的代码来不及处理）。所以另开一个很小的 Node 进程
 * （同一个 exe，ELECTRON_RUN_AS_NODE）看着主进程：主进程不是正常退出的，就等几秒再把应用按原来的参数重新拉起来，
 * 启动时 host 会等资源管理器建好桌面再嵌。
 *
 *   主进程  startWatchdog() → fork(watchdog.js) → 发 hello（怎么重启）；正常退出前发 bye
 *   看门狗  IPC 断了：收到过 bye → 什么都不做；没收到 → shouldRelaunch 同意就重启，然后自己退出
 * 防止崩了又起、起了又崩：10 分钟里最多重启 3 次（历次时刻经环境变量 GSD_RELAUNCH_HISTORY 传下去）。
 * 不引用 electron。
 */
import { fork, type ChildProcess } from 'node:child_process'

export const RELAUNCH_LIMIT = 3
export const RELAUNCH_WINDOW_MS = 10 * 60_000
/** 崩溃后等一会儿再拉起（资源管理器还在重启） */
export const RELAUNCH_DELAY_MS = 3_000
export const RELAUNCH_ENV = 'GSD_RELAUNCH_HISTORY'

/** 环境变量里的历次重启时刻（毫秒），坏的丢掉 */
export function relaunchHistory(env: NodeJS.ProcessEnv): number[] {
  return (env[RELAUNCH_ENV] ?? '')
    .split(',')
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
}

/** 最近 10 分钟里已经重启过 3 次就不再重启 */
export function shouldRelaunch(history: number[], now: number): boolean {
  return history.filter((t) => now - t < RELAUNCH_WINDOW_MS).length < RELAUNCH_LIMIT
}

/** 重启用的环境：去掉看门狗自己的 ELECTRON_RUN_AS_NODE，记上这次重启 */
export function relaunchEnv(env: NodeJS.ProcessEnv, history: number[], now: number): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env }
  delete out.ELECTRON_RUN_AS_NODE
  out[RELAUNCH_ENV] = [...history.filter((t) => now - t < RELAUNCH_WINDOW_MS), now].join(',')
  return out
}

export type WatchdogMessage =
  | { kind: 'hello'; execPath: string; args: string[]; cwd: string; history: number[] }
  | { kind: 'bye' }

export interface WatchdogHandle {
  /** 正常退出：告诉看门狗不用重启 */
  bye(): void
  pid: number | undefined
}

export interface StartWatchdogOptions {
  /** watchdog.js 的路径 */
  script: string
  execPath: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
}

export function startWatchdog(o: StartWatchdogOptions): WatchdogHandle {
  const env: NodeJS.ProcessEnv = { ...o.env, ELECTRON_RUN_AS_NODE: '1' }
  delete env[RELAUNCH_ENV]
  const child: ChildProcess = fork(o.script, [], {
    env,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  child.unref()
  // IPC 通道本身也会让主进程等它：解除引用，主进程照常退出
  ;(child.channel as { unref?: () => void } | undefined)?.unref?.()
  const send = (m: WatchdogMessage) => {
    try {
      if (child.connected) child.send(m)
    } catch {
      // 看门狗已经没了：不影响主进程
    }
  }
  send({ kind: 'hello', execPath: o.execPath, args: o.args, cwd: o.cwd, history: relaunchHistory(o.env) })
  let done = false
  return {
    pid: child.pid,
    bye() {
      if (done) return
      done = true
      send({ kind: 'bye' })
      try {
        child.disconnect()
      } catch {
        // 已经断了
      }
    },
  }
}
