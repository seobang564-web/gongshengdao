/**
 * preload：页面和主进程之间唯一的通道。页面里没有 Node，只有这里暴露的 window.gsd。
 * 通道名对着白名单查一遍——页面万一被注入了脚本，也调不到表以外的通道。
 */
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { isAppEvent, type AppEvent } from '@shared/events'
import { isChatStreamEvent } from '@shared/chat'
import { isDesktopEvent } from '@shared/desktop'
import { CHAT_STREAM_CHANNEL, DESKTOP_CHANNEL, EVENT_CHANNEL, IPC_CHANNELS, NAVIGATE_CHANNEL, type GsdApi } from '@shared/ipc'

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
  onNavigate(handler) {
    // 只接受应用内的路径（以 / 开头），不让主进程以外的东西借它跳到外部地址
    const listener = (_e: IpcRendererEvent, path: unknown) => {
      if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')) handler(path)
    }
    ipcRenderer.on(NAVIGATE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(NAVIGATE_CHANNEL, listener)
  },
  onChatStream(handler) {
    const listener = (_e: IpcRendererEvent, event: unknown) => {
      if (isChatStreamEvent(event)) handler(event)
    }
    ipcRenderer.on(CHAT_STREAM_CHANNEL, listener)
    return () => ipcRenderer.removeListener(CHAT_STREAM_CHANNEL, listener)
  },
  onDesktop(handler) {
    const listener = (_e: IpcRendererEvent, event: unknown) => {
      if (isDesktopEvent(event)) handler(event)
    }
    ipcRenderer.on(DESKTOP_CHANNEL, listener)
    return () => ipcRenderer.removeListener(DESKTOP_CHANNEL, listener)
  },
  pathForFile(file) {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
}

contextBridge.exposeInMainWorld('gsd', api)
