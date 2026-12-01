/**
 * 渲染进程 ↔ 主进程的 IPC 约定：通道名、参数和返回值的类型。
 * 渲染进程不开 Node，只能通过 preload 暴露的 window.gsd 调这里列出来的通道。
 * 新功能要加通道：在 IpcInvokeMap 里加一行，主进程 ipc.ts 里注册处理函数，类型会自动对上。
 */
import type { Appearance } from './appearance'
import type { AppEvent } from './events'
import type {
  Clash,
  Course,
  CourseInput,
  CourseOverride,
  DateStr,
  DayInfo,
  OverrideInput,
  PeriodTime,
  PeriodsInput,
  TermInput,
  TimetableData,
} from './timetable'

/** 主进程把事件广播给所有窗口用的通道 */
export const EVENT_CHANNEL = 'gsd:event'

/** 识别服务（Python 子进程）的状态 */
export interface OcrStatus {
  /** stopped：没启动或已停；starting：已拉起，等它报 ready；ready：可用；restarting：崩了，正在等重启 */
  state: 'stopped' | 'starting' | 'ready' | 'restarting'
  /** 服务自己报的版本号；还没 ready 时是 null */
  version: string | null
  /** Python 版本；还没 ready 时是 null */
  python: string | null
  /** 累计重启次数 */
  restarts: number
  /** 最近一次出错的原因（启动失败、崩溃、超时）；没出过错是 null */
  lastError: string | null
}

/** 诊断页显示的内容 */
export interface DiagInfo {
  appVersion: string
  electron: string
  chrome: string
  node: string
  platform: string
  /** 数据库迁移到了第几版 */
  dbVersion: number
  dbPath: string
  logDir: string
  ocr: OcrStatus
}

/** 一次 ping 的结果：主进程 → Python → 主进程 走一个来回 */
export interface OcrPingResult {
  ok: boolean
  /** 来回耗时（毫秒） */
  ms: number
  /** 失败原因；成功时是 null */
  error: string | null
}

/** invoke 通道：通道名 → 参数表与返回值 */
export interface IpcInvokeMap {
  'diag:get': { args: []; result: DiagInfo }
  'ocr:ping': { args: []; result: OcrPingResult }
  'settings:get': { args: [key: string]; result: unknown }
  'settings:set': { args: [key: string, value: unknown]; result: void }
  /** 保存外观设置，并让系统标题栏跟着换浅色 / 深色；返回整理后实际存下的值 */
  'appearance:set': { args: [appearance: Appearance]; result: Appearance }
  /** 课表页、设置页要的全部：学期、节次、节次设置、课程 */
  'timetable:get': { args: []; result: TimetableData }
  /** 新建或修改一门课（连同全部上课时段）；返回存好的课 */
  'timetable:saveCourse': { args: [input: CourseInput]; result: Course }
  'timetable:deleteCourse': { args: [id: number]; result: void }
  /** 某一天的课（日期是页面按本地时间取的 YYYY-MM-DD） */
  'timetable:day': { args: [date: DateStr]; result: DayInfo }
  /** 设学期：「这天是第几周」；返回推出的第 1 周周一 */
  'term:set': { args: [input: TermInput]; result: DateStr }
  /** 存节次；返回存好的各节起止 */
  'periods:set': { args: [input: PeriodsInput]; result: PeriodTime[] }
  /** 加一条调课（3 号分支）；检查不过会抛错。返回存好的记录和撞课警告（不拦） */
  'override:add': { args: [input: OverrideInput]; result: { override: CourseOverride; clashes: Clash[] } }
  /** 撤销一条调课；返回被删的那条，已经不在了是 null */
  'override:remove': { args: [id: number]; result: CourseOverride | null }
}

export type IpcChannel = keyof IpcInvokeMap
export const IPC_CHANNELS = [
  'diag:get',
  'ocr:ping',
  'settings:get',
  'settings:set',
  'appearance:set',
  'timetable:get',
  'timetable:saveCourse',
  'timetable:deleteCourse',
  'timetable:day',
  'term:set',
  'periods:set',
  'override:add',
  'override:remove',
] as const satisfies readonly IpcChannel[]

/** preload 暴露给页面的接口（window.gsd） */
export interface GsdApi {
  invoke<C extends IpcChannel>(
    channel: C,
    ...args: IpcInvokeMap[C]['args']
  ): Promise<IpcInvokeMap[C]['result']>
  /** 订阅主进程广播的事件；返回值是取消订阅的函数 */
  onEvent(handler: (event: AppEvent) => void): () => void
}
