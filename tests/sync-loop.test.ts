/**
 * 首页的两个循环视频保持同步（app/renderer/src/player/SyncLoop.ts）：开头、每圈接缝、窗口回来时对齐，别的时候不许跳。
 * 用假视频：跳转要过一会儿才完成，完成时触发 seeked 和 canplay（Chromium 就是这样，原来「一直跳回开头」就是这么来的）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { SyncLoop, type LoopVideo } from '../app/renderer/src/player/SyncLoop'

const DURATION = 8

class FakeVideo implements LoopVideo {
  readyState = 0
  seeking = false
  paused = true
  error: unknown = null
  seeks = 0
  plays = 0
  /** 页面里挂在视频事件上的处理函数 */
  onEvent: () => void = () => {}
  private t = 0

  get currentTime() {
    return this.t
  }
  set currentTime(at: number) {
    this.t = at
    if (this.readyState === 0) return
    this.seeking = true
    this.seeks++
  }
  get ended() {
    return this.t >= DURATION && !this.seeking
  }
  play() {
    this.paused = false
    this.plays++
    return Promise.resolve()
  }
  pause() {
    this.paused = true
  }
  /** 加载好了：canplay */
  load() {
    this.readyState = 4
    this.onEvent()
  }
  /** 跳转完成：先 seeked，再 canplay */
  finishSeek() {
    if (!this.seeking) return
    this.seeking = false
    this.onEvent()
    this.onEvent()
  }
  /** 过了 s 秒；播到结尾就停住并触发 ended */
  tick(s: number) {
    if (this.paused || this.seeking) return
    this.t = Math.min(DURATION, this.t + s)
    if (this.t < DURATION) return
    this.paused = true
    this.onEvent()
  }
}

let visible: boolean
let sync: SyncLoop
let bg: FakeVideo
let char: FakeVideo

function newPair() {
  bg = new FakeVideo()
  char = new FakeVideo()
  for (const v of [bg, char]) v.onEvent = () => sync.step()
  sync.use([bg, char])
}
/** 两个都加载好，播起来 */
function start() {
  bg.load()
  char.load()
}
const both = <T>(f: (v: FakeVideo) => T) => [f(bg), f(char)]

beforeEach(() => {
  visible = true
  sync = new SyncLoop(() => visible)
  newPair()
})

describe('开头', () => {
  it('一个先好了要等另一个，都好了一起播，一次都不用跳', () => {
    bg.load()
    expect(both((v) => v.paused)).toEqual([true, true])
    char.load()
    expect(both((v) => v.paused)).toEqual([false, false])
    expect(both((v) => v.seeks)).toEqual([0, 0])
  })

  it('播起来以后再来多少次 canplay 都不跳回开头', () => {
    start()
    for (let i = 0; i < 100; i++) {
      bg.tick(0.01)
      char.tick(0.01)
      bg.onEvent()
      char.onEvent()
    }
    expect(both((v) => v.seeks)).toEqual([0, 0])
    expect(both((v) => v.plays)).toEqual([1, 1])
    expect(bg.currentTime).toBeCloseTo(1)
  })

  it('换了时段（新的一对视频）重新对齐，旧的那一对再来事件也没有影响', () => {
    start()
    const old = [bg, char]
    newPair()
    for (const v of old) v.onEvent()
    expect(both((v) => v.paused)).toEqual([true, true])
    start()
    expect(both((v) => [v.paused, v.currentTime])).toEqual([
      [false, 0],
      [false, 0],
    ])
  })

  it('只有背景（没有人物层）也照样播', () => {
    sync.use([bg])
    bg.load()
    expect(bg.paused).toBe(false)
  })
})

describe('转圈', () => {
  it('先播完的停在最后一帧等，都播完了一起从头播；每圈只跳一次', () => {
    start()
    for (let loop = 1; loop <= 5; loop++) {
      // 人物层慢半帧
      bg.tick(DURATION)
      char.tick(DURATION - 0.02)
      expect(bg.seeks).toBe(loop - 1)
      expect(bg.paused).toBe(true)
      char.tick(0.02)
      expect(both((v) => [v.currentTime, v.seeks])).toEqual([
        [0, loop],
        [0, loop],
      ])
      // 跳转有快有慢：都跳完才一起播
      char.finishSeek()
      expect(both((v) => v.paused)).toEqual([true, true])
      bg.finishSeek()
      expect(both((v) => v.paused)).toEqual([false, false])
    }
  })
})

describe('窗口藏起来', () => {
  const hide = () => {
    visible = false
    sync.visibilityChanged()
  }
  const show = () => {
    visible = true
    sync.visibilityChanged()
  }

  it('藏起来就停，回来从停下的地方一起接着播，有差的也对齐', () => {
    start()
    bg.tick(3)
    char.tick(3.08)
    hide()
    expect(both((v) => v.paused)).toEqual([true, true])
    show()
    expect(both((v) => v.currentTime)).toEqual([3, 3])
    bg.finishSeek()
    expect(both((v) => v.paused)).toEqual([true, true])
    char.finishSeek()
    expect(both((v) => v.paused)).toEqual([false, false])
  })

  it('藏着的时候加载好了、跳转完了都不播，回来才播', () => {
    hide()
    start()
    expect(both((v) => v.paused)).toEqual([true, true])
    show()
    bg.finishSeek()
    char.finishSeek()
    expect(both((v) => [v.paused, v.currentTime])).toEqual([
      [false, 0],
      [false, 0],
    ])
  })

  it('刚好在接缝上藏起来（一个播完了、一个还差一点），回来一起从头播', () => {
    start()
    bg.tick(DURATION)
    char.tick(DURATION - 0.02)
    hide()
    show()
    bg.finishSeek()
    char.finishSeek()
    expect(both((v) => [v.paused, v.currentTime])).toEqual([
      [false, 0],
      [false, 0],
    ])
  })
})

describe('视频坏了', () => {
  it('人物层加载失败：背景照样播、照样转圈', () => {
    bg.load()
    char.error = { code: 4 }
    char.onEvent()
    expect(bg.paused).toBe(false)
    bg.tick(DURATION)
    bg.finishSeek()
    expect([bg.paused, bg.currentTime]).toEqual([false, 0])
    expect(char.plays).toBe(0)
  })

  it('两个都坏了：什么都不做，也不报错', () => {
    for (const v of [bg, char]) v.error = { code: 4 }
    expect(() => {
      sync.step()
      sync.visibilityChanged()
    }).not.toThrow()
  })
})
