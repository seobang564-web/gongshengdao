/**
 * 看门狗进程本身（单独打成 out/main/watchdog.js，由 relaunch.ts 的 startWatchdog 用 ELECTRON_RUN_AS_NODE 拉起）。
 * 只做一件事：主进程的 IPC 断了、又没说过 bye，就按 hello 里的参数把应用重新拉起来，然后退出。
 */
import { spawn } from 'node:child_process'
import { RELAUNCH_DELAY_MS, relaunchEnv, shouldRelaunch, type WatchdogMessage } from './relaunch'

let hello: Extract<WatchdogMessage, { kind: 'hello' }> | null = null
let bye = false

process.on('message', (m: WatchdogMessage) => {
  if (m?.kind === 'hello') hello = m
  else if (m?.kind === 'bye') bye = true
})

process.on('disconnect', () => {
  if (bye || !hello) process.exit(0)
  const h = hello
  const now = Date.now()
  if (!shouldRelaunch(h.history, now)) process.exit(0)
  setTimeout(() => {
    try {
      const child = spawn(h.execPath, h.args, {
        cwd: h.cwd,
        env: relaunchEnv(process.env, h.history, now),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      child.unref()
    } finally {
      process.exit(0)
    }
  }, RELAUNCH_DELAY_MS)
})

// 没有 IPC（被人直接运行）就什么都不做
if (!process.send) process.exit(0)
