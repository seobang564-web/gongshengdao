/**
 * 按需加载 koffi（FFI）。加载不了（安装包里缺原生模块等）时返回 null 并记下原因：
 * 桌面窗口退回普通窗口，应用其他部分照常能用。只有 win32.ts、mac.ts 用它。
 */
import { createRequire } from 'node:module'
import type Koffi from 'koffi'

export let koffiError: string | null = null

export function loadKoffi(): typeof Koffi | null {
  try {
    return createRequire(__filename)('koffi') as typeof Koffi
  } catch (e) {
    koffiError = e instanceof Error ? e.message : String(e)
    return null
  }
}
