/**
 * macOS 系统接口（12 号分支）：用 koffi 调 CoreGraphics，查屏幕上的窗口和左键状态。不引用 electron。
 *
 * 只读窗口的位置、层级、所属进程和透明度（kCGWindowBounds / Layer / OwnerPID / Alpha），**不读标题和画面**，
 * 所以不需要「屏幕录制」权限；左键状态用 CGEventSourceButtonState，和 Windows 的 GetAsyncKeyState 一样只是读状态。
 */
import type Koffi from 'koffi'
import { loadKoffi } from './koffi'
import type { MacWindow, Rect } from '@shared/desktop'

export interface MacCg {
  /** 屏幕上的窗口（z 序从上到下，不含桌面元素），坐标是全局的点（左上角原点，和 Electron 的 screen 一致） */
  windows(): MacWindow[]
  leftDown(): boolean
}

let cached: MacCg | null | undefined

export function loadMacCg(): MacCg | null {
  if (cached !== undefined) return cached
  const koffi = process.platform === 'darwin' ? loadKoffi() : null
  cached = koffi ? bind(koffi) : null
  return cached
}

const kCGWindowListOptionOnScreenOnly = 1
const kCGWindowListExcludeDesktopElements = 16
const kCFNumberDoubleType = 13
const kCFStringEncodingUTF8 = 0x08000100
const kCGEventSourceStateCombinedSessionState = 0
const kCGMouseButtonLeft = 0

function bind(koffi: typeof Koffi): MacCg {
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
  const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
  koffi.struct('CGRectFlat', { x: 'double', y: 'double', w: 'double', h: 'double' })

  const CGWindowListCopyWindowInfo = cg.func('void *CGWindowListCopyWindowInfo(uint32_t option, uint32_t relativeTo)')
  const CGRectMakeWithDictionaryRepresentation = cg.func('bool CGRectMakeWithDictionaryRepresentation(void *dict, _Out_ CGRectFlat *rect)')
  const CGEventSourceButtonState = cg.func('bool CGEventSourceButtonState(int32_t state, uint32_t button)')
  const CFArrayGetCount = cf.func('long CFArrayGetCount(void *arr)')
  const CFArrayGetValueAtIndex = cf.func('void *CFArrayGetValueAtIndex(void *arr, long i)')
  const CFDictionaryGetValue = cf.func('void *CFDictionaryGetValue(void *dict, void *key)')
  const CFNumberGetValue = cf.func('bool CFNumberGetValue(void *num, long type, void *out)')
  const CFStringCreateWithCString = cf.func('void *CFStringCreateWithCString(void *alloc, const char *s, uint32_t enc)')
  const CFRelease = cf.func('void CFRelease(void *ref)')

  // 这几个键的值就是和名字一样的字符串；建一次一直用
  const key = (name: string) => CFStringCreateWithCString(null, name, kCFStringEncodingUTF8)
  const K_LAYER = key('kCGWindowLayer')
  const K_BOUNDS = key('kCGWindowBounds')
  const K_PID = key('kCGWindowOwnerPID')
  const K_ALPHA = key('kCGWindowAlpha')
  const numBuf = Buffer.alloc(8)
  const number = (dict: unknown, k: unknown, fallback: number): number => {
    const v = CFDictionaryGetValue(dict, k)
    if (!v) return fallback
    return CFNumberGetValue(v, kCFNumberDoubleType, numBuf) ? numBuf.readDoubleLE(0) : fallback
  }

  return {
    windows() {
      const arr = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, 0)
      if (!arr) return []
      try {
        const n = CFArrayGetCount(arr) as number
        const out: MacWindow[] = []
        for (let i = 0; i < n; i++) {
          const d = CFArrayGetValueAtIndex(arr, i)
          const bounds = CFDictionaryGetValue(d, K_BOUNDS)
          const r = { x: 0, y: 0, w: 0, h: 0 }
          if (!bounds || !CGRectMakeWithDictionaryRepresentation(bounds, r)) continue
          const rect: Rect = { x: r.x, y: r.y, width: r.w, height: r.h }
          out.push({ layer: number(d, K_LAYER, 0), rect, pid: number(d, K_PID, 0), alpha: number(d, K_ALPHA, 1) })
        }
        return out
      } finally {
        CFRelease(arr)
      }
    },
    leftDown: () => !!CGEventSourceButtonState(kCGEventSourceStateCombinedSessionState, kCGMouseButtonLeft),
  }
}

