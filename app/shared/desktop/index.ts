/**
 * 桌面窗口（12 号分支，ADR-008）：主进程、页面、测试共用的类型和纯逻辑。
 *
 *   geometry  坐标换算、cover 裁切、工作区锚点
 *   tree      Windows 窗口树：判断布局、嵌入样式、嵌入后校验
 *   pause     遮挡判断、播放 / 暂停 / 静态
 *   pointer   鼠标转发的状态机
 */
import type { Rect } from './geometry'
import type { PlayState } from './pause'
import type { PointerOut } from './pointer'

export * from './geometry'
export * from './tree'
export * from './pause'
export * from './pointer'

/**
 * 三种窗口模式（ADR-008 第 1 节）：
 *   wallpaper    Windows：嵌进桌面壁纸层
 *   mac-desktop  macOS：type 'desktop'（桌面层级）
 *   window       普通窗口：开发、嵌入失败时兜底
 */
export type DesktopMode = 'wallpaper' | 'mac-desktop' | 'window'

/** 存在 settings 的 desktop.config：托盘里切换模式、暂停、模拟电池 */
export interface DesktopConfig {
  /** auto：打包版贴桌面、开发版普通窗口；desktop：贴桌面；window：普通窗口 */
  mode: 'auto' | 'desktop' | 'window'
  paused: boolean
  /** 台式机没有电池：调试菜单里模拟「电池供电」，验证静态画面 */
  fakeBattery: boolean
}

export const DESKTOP_CONFIG_KEY = 'desktop.config'
export const DEFAULT_DESKTOP_CONFIG: DesktopConfig = { mode: 'auto', paused: false, fakeBattery: false }

export function normalizeDesktopConfig(v: unknown): DesktopConfig {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof DesktopConfig, unknown>>
  return {
    mode: o.mode === 'desktop' || o.mode === 'window' ? o.mode : 'auto',
    paused: o.paused === true,
    fakeBattery: o.fakeBattery === true,
  }
}

/** 这个系统上「贴桌面」是哪种；没有就是 null */
export function desktopModeFor(platform: string): DesktopMode | null {
  return platform === 'win32' ? 'wallpaper' : platform === 'darwin' ? 'mac-desktop' : null
}

/**
 * 实际用哪种模式：环境变量 GSD_DESKTOP 优先（只认这个系统支持的），其次设置；auto = 打包版贴桌面、开发版普通窗口。
 */
export function resolveMode(o: { platform: string; packaged: boolean; env?: string; config: DesktopConfig }): DesktopMode {
  const native = desktopModeFor(o.platform)
  if (o.env === 'window') return 'window'
  if (o.env && o.env === native) return native
  if (o.config.mode === 'window') return 'window'
  if (o.config.mode === 'desktop' || o.packaged) return native ?? 'window'
  return 'window'
}

/** 一段叠在背景上的透明人物层（坐标是 2560×1440 画面里的） */
export interface DesktopOverlay {
  src: string
  x: number
  y: number
  w: number
  h: number
}

/** 桌面页要播的东西：背景视频 + 人物层；没有视频时页面显示静帧 */
export interface DesktopMedia {
  bg: string
  width: number
  height: number
  overlays: DesktopOverlay[]
}

/** 页面怎么布局：卡片离窗口四边多远（避开任务栏）、要不要显示调试叠层、鼠标怎么进来 */
export interface DesktopLayout {
  mode: DesktopMode
  insets: { top: number; right: number; bottom: number; left: number }
  debug: boolean
  /** native：sendInputEvent（页面跟普通窗口一样）；synthetic：主进程推坐标，页面自己合成事件 */
  forward: 'native' | 'synthetic' | 'none'
  media: DesktopMedia | null
  /** 实机验证模式：右上角放测试卡片（按钮 + 勾选框 + 计数），不放待办卡 */
  probe: boolean
}

/** 主进程推给桌面页的消息（DESKTOP_CHANNEL） */
export type DesktopEvent =
  | { kind: 'layout'; layout: DesktopLayout }
  | { kind: 'state'; play: PlayState; visible: boolean }
  | { kind: 'pointer'; event: PointerOut }
  | { kind: 'probe'; view: ProbeView }

const KINDS = new Set(['layout', 'state', 'pointer', 'probe'])
export function isDesktopEvent(v: unknown): v is DesktopEvent {
  return !!v && typeof v === 'object' && KINDS.has((v as { kind?: unknown }).kind as string)
}

/** 桌面页每秒报一次（帧率计数，SPEC-DS-10；验证工具也用） */
export interface DesktopStats {
  /** 背景视频这一秒实际呈现的帧数（requestVideoFrameCallback） */
  bgFps: number
  /** 人物层这一秒呈现的帧数（没有人物层是 null） */
  overlayFps: number | null
  /** 累计丢帧（getVideoPlaybackQuality） */
  dropped: number
  /** 页面还在不在渲染：每秒请求一次 requestAnimationFrame，上一秒那次回来了是 1，没回来是 0 */
  raf: number
  /** 页面收到的鼠标事件累计数：悬停、点击（来源分开数，验证转发方式用） */
  pointer: { hover: number; click: number; syntheticClick: number }
}

// —— 实机验证工具（ADR-008 的清单） ——

export type ProbeStatus = 'pending' | 'running' | 'wait' | 'pass' | 'fail' | 'skip'

export interface ProbeStepView {
  id: string
  /** ADR-008 清单的第几项 */
  item: number
  title: string
  /** 要用户做的事；空 = 全自动 */
  todo: string
  /** wait 时显示的按钮 */
  ask: 'done' | 'yesno' | null
  status: ProbeStatus
  /** 结果的一句话 */
  detail: string
}

export interface ProbeView {
  steps: ProbeStepView[]
  outDir: string
  finished: boolean
}

export type ProbeAnswer = 'done' | 'yes' | 'no' | 'skip'

export type { Rect }
