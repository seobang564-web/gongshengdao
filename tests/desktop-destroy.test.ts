import { describe, expect, it } from 'vitest'
import { guardWallpaperDestroy } from '../app/main/desktop/win32'

const WM_DESTROY = 0x0002
const WM_NCDESTROY = 0x0082

// 模拟 Electron 的同步消息钩子。每个窗口各自接收消息，补发也会同步回到同一个钩子。
function wallpaper() {
  const hooks = new Map<number, () => void>()
  const sequence: number[] = []
  const dispatch = (msg: number) => {
    hooks.get(msg)?.()
    sequence.push(msg)
  }
  guardWallpaperDestroy({ hookWindowMessage(msg, fn) { hooks.set(msg, fn) } }, () => dispatch(WM_DESTROY))
  return { dispatch, sequence }
}

describe('Explorer 退出时壁纸子窗口的销毁顺序', () => {
  it('父进程被终止，只收到最后的消息，先完成一次销毁通知', () => {
    const w = wallpaper()
    w.dispatch(WM_NCDESTROY)
    expect(w.sequence).toEqual([WM_DESTROY, WM_NCDESTROY])
  })

  it('正常关闭不重复发送，重建出的窗口有独立状态', () => {
    const old = wallpaper()
    old.dispatch(WM_DESTROY)
    old.dispatch(WM_NCDESTROY)
    expect(old.sequence).toEqual([WM_DESTROY, WM_NCDESTROY])
    const next = wallpaper()
    next.dispatch(WM_NCDESTROY)
    expect(next.sequence).toEqual([WM_DESTROY, WM_NCDESTROY])
  })

  it('异常重复或重入的末尾消息不会再次触发清理', () => {
    const w = wallpaper()
    w.dispatch(WM_NCDESTROY)
    w.dispatch(WM_NCDESTROY)
    expect(w.sequence).toEqual([WM_DESTROY, WM_NCDESTROY, WM_NCDESTROY])
  })
})
