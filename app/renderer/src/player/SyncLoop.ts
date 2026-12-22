/**
 * 首页的两个循环视频（背景、站着待机的伊蕾娜）一起播，画面始终对得上。
 *
 * 只有一个动作 align(at)：都停下、都跳到第 at 秒，等都能播了，在同一刻一起 play。三种时候用它：
 *   刚打开、换了时段   从头
 *   两个都播完一圈     从头
 *   窗口藏起来又回来   从停下的地方接着播
 * 播起来以后，再来的 canplay / seeked 一律不理：跳转完也会触发它们。原来是每来一次就跳回开头，画面一直停在第 0 秒（12-22 修）。
 *
 * 为什么不用 <video loop> 只在开头对齐一次：两个视频各转各的，每次接缝都会差一点点，藏久了再回来解码器重新启动，
 * 一下子差 2 帧，而且补不回来（Mac 实测，数字在 evidence/home_video_quit/）。
 *
 * 桌面窗口不用这个，用 ClipPlayer。这里不引用 DOM 类型，Vitest 用假视频直接测。
 */

/** <video> 里用到的这几样 */
export interface LoopVideo {
  currentTime: number
  readonly readyState: number
  readonly seeking: boolean
  readonly ended: boolean
  /** 坏了的（加载、解码失败）不等它，另一个照样播 */
  readonly error: unknown
  play(): Promise<void>
  pause(): void
}

/** HTMLMediaElement.HAVE_FUTURE_DATA：从现在的位置能往下播 */
const CAN_PLAY = 3

export class SyncLoop {
  private videos: LoopVideo[] = []
  /** 正在等都能播；false = 已经一起播起来了 */
  private waiting = true

  constructor(private visible: () => boolean) {}

  /** 换了一对视频（刚打开、换时段）：它们本来就停在开头，等都能播 */
  use(videos: LoopVideo[]): void {
    this.videos = videos
    this.waiting = true
    this.step()
  }

  /** 视频的 canplay / seeked / ended / error 都调它 */
  step(): void {
    const vs = this.alive()
    if (!vs.length) return
    if (!this.waiting) {
      if (vs.every((v) => v.ended)) this.align(0)
      return
    }
    if (!this.visible() || vs.some((v) => v.seeking || v.readyState < CAN_PLAY)) return
    this.waiting = false
    // 藏起来时 pause 会打断 play，那种报错不用管
    for (const v of vs) v.play().catch(() => {})
  }

  /** 窗口藏起来就停，回来从停下的地方一起接着播 */
  visibilityChanged(): void {
    const vs = this.alive()
    if (!vs.length) return
    if (this.visible()) this.align(vs[0].ended ? 0 : vs[0].currentTime)
    else for (const v of vs) v.pause()
  }

  private align(at: number): void {
    this.waiting = true
    for (const v of this.alive()) {
      v.pause()
      v.currentTime = at
    }
  }

  private alive(): LoopVideo[] {
    return this.videos.filter((v) => !v.error)
  }
}
