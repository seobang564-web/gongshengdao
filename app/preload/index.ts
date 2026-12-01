/**
 * preload：页面和主进程之间唯一的通道。页面里没有 Node，只有这里暴露的 window.gsd。
 * 通道名对着白名单查一遍——页面万一被注入了脚本，也调不到表以外的通道。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { isAppEvent, type AppEvent } from '@shared/events'
import { EVENT_CHANNEL, IPC_CHANNELS, type GsdApi } from '@shared/ipc'

const allowed: readonly string[] = IPC_CHANNELS

const api: GsdApi = {
  invoke(channel, ...args) {
    if (!allowed.includes(channel)) return Promise.reject(new Error(`没有这个通道：${channel}`))
    return ipcRenderer.invoke(channel, ...args)
  },
  onEvent(handler) {
    const listener = (_e: IpcRendererEvent, event: unknown) => {
      if (isAppEvent(event)) handler(event as AppEvent)
    }
    ipcRenderer.on(EVENT_CHANNEL, listener)
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, listener)
  },
}

contextBridge.exposeInMainWorld('gsd', api)
