/**
 * 渲染进程 ↔ 主进程的 IPC 约定：通道名、参数和返回值的类型。
 * 渲染进程不开 Node，只能通过 preload 暴露的 window.gsd 调这里列出来的通道。
 * 新功能要加通道：在 IpcInvokeMap 里加一行，主进程 ipc.ts 里注册处理函数，类型会自动对上。
 */
import type { MemcheckReport, PersonaView } from './memory'
import type { CardCorner, DesktopEvent, DesktopLayout, DesktopStats, PlayState, PopupAnchor, PopupClosed, PopupRequest, ProbeAnswer, ProbeView } from './desktop'
import type { DayFlowView } from './dayflow'
import type { Appearance } from './appearance'
import type { OnboardingView } from './release'
import type { HomeMedia, MediaDirStatus, PlayerCommand, PlayerDebugAction, PlayerStatus, SceneId, StartedReport } from './player'
import type { AppEvent } from './events'
import type {
  Course,
  CourseInput,
  DateStr,
  DayInfo,
  PeriodTime,
  PeriodsInput,
  TermInput,
  TimetableData,
} from './timetable'
import type { RoutineInput, RoutineItem, ScheduleConfig, Task, TaskInput, TempEvent } from './schedule'
import type { Change, ConfirmResult, KeepResult, Proposal } from './reschedule'
import type { ReminderConfig, ReminderItem, ReminderSettingsView, SnoozeUntil } from './reminders'
import type { CheckResult, FinishAnswer, ScheduleSettings, TaskSummary, TodayView } from './todo'
import type { ImportConfig, ImportInput, ImportMode, ImportSummary, ImportView } from './timetable-import'
import type {
  CardAction,
  CardActionResult,
  ChatMessageView,
  ChatSendResult,
  ChatStreamEvent,
  LatencyReport,
  ModelConfig,
  ModelConfigView,
  ModelTestResult,
  PersonaId,
  ProviderId,
  ToolcheckReport,
} from './chat'

/** 主进程把事件广播给所有窗口用的通道 */
export const EVENT_CHANNEL = 'gsd:event'
/** 主进程让页面跳到某一页（点系统通知打开今日待办） */
export const NAVIGATE_CHANNEL = 'gsd:navigate'
/** 聊天回复的流（9 号分支）：主进程一段段推给页面，见 @shared/chat 的 ChatStreamEvent */
export const CHAT_STREAM_CHANNEL = 'gsd:chat'
/** 桌面窗口（12 号分支）：主进程推给桌面页的布局、播放状态、转发的鼠标、验证工具进度，见 @shared/desktop 的 DesktopEvent */
export const DESKTOP_CHANNEL = 'gsd:desktop'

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
  /** 课表导入（8 号分支）：系统选文件框，返回图片路径；取消是 null */
  'import:pickImage': { args: []; result: string | null }
  /** 识别一张课表图 → 草稿（失败返回 ok: false 和原因，不抛错） */
  'import:recognize': { args: [input: ImportInput]; result: ImportView }
  /** 预先加载 OCR 模型（打开导入页时调）；返回有没有成功 */
  'import:warmup': { args: []; result: boolean }
  /** 保存前看影响：替换 / 追加会新建、修改、删除多少（不写库；检查不过会抛错） */
  'import:preview': { args: [courses: CourseInput[], mode: ImportMode]; result: ImportSummary }
  /** 保存进课表（一个事务）并重排；sessionId 是这次导入，保存后删临时文件 */
  'import:save': { args: [sessionId: string | null, courses: CourseInput[], mode: ImportMode]; result: ImportSummary }
  /** 取消这次导入：删临时文件 */
  'import:discard': { args: [sessionId: string]; result: void }
  /**
   * 「没认出来」时用 AI（通义千问 VL）识别这次导入的图片（9 号分支）。consent 必须是 true：
   * 页面先弹确认框说明会上传这一张图片，用户点了才调（只对这一张，不改设置）
   */
  'import:aiRecognize': { args: [sessionId: string, consent: true]; result: ImportView }
  /** 设置 → 课表导入：AI 核验开关和同意记录 */
  'import:getConfig': { args: []; result: ImportConfig }
  'import:setConfig': { args: [patch: Partial<ImportConfig>]; result: ImportConfig }
  /** 设学期：「这天是第几周」；返回推出的第 1 周周一 */
  'term:set': { args: [input: TermInput]; result: DateStr }
  /** 存节次；返回存好的各节起止 */
  'periods:set': { args: [input: PeriodsInput]; result: PeriodTime[] }
  /** 待办卡（5 号分支）：今天的阶段、截止标注、风险、放不下的、减量建议、等着回答「整个写完了吗」的任务 */
  'todo:today': { args: []; result: TodayView }
  /** 任务列表：全部任务和各自的进度 */
  'todo:tasks': { args: []; result: TaskSummary[] }
  /** 新建或修改任务，然后重排；检查不过会抛错 */
  'todo:saveTask': { args: [input: TaskInput]; result: Task }
  'todo:deleteTask': { args: [id: number]; result: void }
  /** 勾掉一段：扣剩余耗时、重排、发 task_done；askFinished = 要问「整个写完了吗」 */
  'todo:check': { args: [blockId: number]; result: CheckResult }
  /** 撤销勾选 */
  'todo:uncheck': { args: [blockId: number]; result: void }
  /** 等待反馈的一段没做：删掉，分钟回到排程队列 */
  'todo:skip': { args: [blockId: number]; result: void }
  /** 回答「整个写完了吗」（任务列表的「标记完成」也走它） */
  'todo:finish': { args: [taskId: number, answer: FinishAnswer]; result: Task }
  /** 作息设置页：窗口和缓冲、默认值、作息固定项 */
  'schedule:get': { args: []; result: ScheduleSettings }
  /** 改作息窗口和缓冲（可以只给要改的几项），然后重排 */
  'schedule:setConfig': { args: [patch: Partial<ScheduleConfig>]; result: ScheduleConfig }
  'schedule:saveRoutine': { args: [input: RoutineInput]; result: RoutineItem }
  'schedule:deleteRoutine': { args: [id: number]; result: void }
  /**
   * 重排确认（6 号分支）：加 / 删临时活动、加 / 撤销调课、每日必做减量、标红的段重新安排，都先出方案（不写库）。
   * 检查不过会抛错。needsConfirm = false 时页面直接 confirm。
   */
  'reschedule:propose': { args: [change: Change]; result: Proposal }
  /** 确认调整：结果和方案一样才写；安排变了返回 stale + 新方案 */
  'reschedule:confirm': { args: [id: string]; result: ConfirmResult }
  /** 暂不调整：改动照写，要挪的段钉在原地（减量、重新安排什么都不写） */
  'reschedule:keep': { args: [id: string]; result: KeepResult }
  /** 放弃：什么都不写 */
  'reschedule:discard': { args: [id: string]; result: void }
  /** 临时活动列表（按日期范围） */
  'event:list': { args: [range: { from?: DateStr; to?: DateStr }]; result: TempEvent[] }
  /** 提醒（7 号分支）：现在要显示的提醒（没点「知道了」、还有意义的），最新的在前 */
  'reminders:list': { args: []; result: ReminderItem[] }
  /** 知道了：只表示收到，不解除截止风险；返回这次有没有改 */
  'reminders:ack': { args: [id: number]; result: boolean }
  /** 暂停这个作业的截止风险提醒到今晚 / 明早；返回暂停到的时刻（毫秒） */
  'reminders:snooze': { args: [taskId: number, until: SnoozeUntil]; result: number }
  /** 提醒设置页：设置、默认值、睡觉时段（来自作息） */
  'reminders:getSettings': { args: []; result: ReminderSettingsView }
  /** 改提醒设置（可以只给要改的几项）；检查不过会抛错 */
  'reminders:setConfig': { args: [patch: Partial<ReminderConfig>]; result: ReminderConfig }
  /** 试发一条系统通知（诊断页，手动演示用）；返回有没有发出去 */
  'reminders:testNotify': { args: []; result: boolean }
  /** 聊天（9 号分支）：翻记录，比 before 早的最近 limit 条（默认最新 50 条），从早到晚 */
  'chat:history': { args: [opts: { before?: number; limit?: number }]; result: ChatMessageView[] }
  /** 发一句：存好马上返回 turnId，回复走 CHAT_STREAM_CHANNEL；正在回上一句时抛错 */
  'chat:send': { args: [text: string]; result: ChatSendResult }
  /** 停止正在回的这一轮；返回有没有停 */
  'chat:stop': { args: [turnId: string]; result: boolean }
  /** 聊天卡片上的按钮（10 号）：确认调整 / 暂不调整 / 放弃 / 撤销 */
  'chat:card': { args: [cardId: number, action: CardAction]; result: CardActionResult }
  /** 设置 → 模型密钥：模型名、地址、有没有填密钥（密钥本身不给页面） */
  'model:getConfig': { args: []; result: ModelConfigView }
  'model:setConfig': { args: [config: ModelConfig]; result: ModelConfigView }
  /** 保存密钥（只进不出：加密存进本机，页面拿不回来） */
  'model:setKey': { args: [provider: ProviderId, key: string]; result: ModelConfigView }
  'model:clearKey': { args: [provider: ProviderId]; result: ModelConfigView }
  /** 测试连接：发一句固定的话，看通不通、首字多久 */
  'model:test': { args: [provider: ProviderId]; result: ModelTestResult }
  /** 首字耗时测试 50 次（SPEC-AI-4，只有开发版能用）；进度走 CHAT_STREAM_CHANNEL 的 latency */
  'model:latency': { args: []; result: LatencyReport }
  /** 工具调用话术测试（10 号，SPEC-AI-1 / SC-5 / AI-2，只有开发版）；进度走 CHAT_STREAM_CHANNEL 的 toolcheck */
  'model:toolcheck': { args: []; result: ToolcheckReport }
  /** 人物（11 号）：两个对话对象、当前是谁、记忆的个数和向量模型状态（没有记忆清单） */
  'persona:get': { args: []; result: PersonaView }
  /** 切换对话对象（回复中不能切）；页面收到 CHAT_STREAM_CHANNEL 的 reset 后重读记录 */
  'persona:set': { args: [id: PersonaId]; result: PersonaView }
  /** 删除全部记忆：连两个人物的聊天记录一起清；课表、任务、作息保留 */
  'memory:clearAll': { args: []; result: { memories: number; messages: number } }
  /** 记忆测试（SPEC-AI-3，只有开发版）：全新内存库里走一遍；进度走 CHAT_STREAM_CHANNEL 的 memcheck */
  'memory:memcheck': { args: []; result: MemcheckReport }
  /** 桌面页（12 号）打开时要：布局（卡片锚点、鼠标怎么进来、要播的视频）和现在的播放状态 */
  'desktop:hello': { args: []; result: { layout: DesktopLayout; play: PlayState; visible: boolean } }
  /** 桌面页每秒报一次帧率、丢帧、收到的鼠标事件数（SPEC-DS-10 的帧率计数） */
  'desktop:stats': { args: [stats: DesktopStats]; result: void }
  /** 从桌面打开主窗口的某一页（桌面上没有键盘，录入都在主窗口） */
  'desktop:openMain': { args: [path: string]; result: void }
  /** 14 号：桌面页弹浮层（「整个写完了吗」、重排确认卡、点人物的输入条），贴在桌面图标上面 */
  'desktop:popup': { args: [req: PopupRequest, anchor: PopupAnchor]; result: void }
  /** 14 号：卡片的角、收起 */
  'desktop:cards': { args: [patch: { corner?: CardCorner; collapsed?: boolean }]; result: void }
  /** 14 号：浮层页面要它的内容；没有是 null */
  'popup:get': { args: []; result: PopupRequest | null }
  /** 浮层页面按内容高度改窗口大小 */
  'popup:resize': { args: [height: number]; result: void }
  /** 浮层答完了（关掉；结果告诉桌面页） */
  'popup:done': { args: [result: PopupClosed['result']]; result: void }
  /** 14 号：现在的日程状态（起床 / 空闲 / 上课 / 学习 / 睡觉）；变了另有 schedule_state 事件 */
  'dayflow:get': { args: []; result: DayFlowView }
  /** 实机验证工具（ADR-008 清单）：现在的进度；不在验证模式是 null */
  'probe:get': { args: []; result: ProbeView | null }
  /** 验证面板上的按钮：做完了 / 看到了 / 没看到 / 跳过 */
  'probe:answer': { args: [stepId: string, answer: ProbeAnswer]; result: void }
  /** 桌面播放器（13 号）：桌面页打开 / 重建时要现在该播什么（按顺序执行这几条命令） */
  'player:hello': { args: []; result: PlayerCommand[] }
  /** 桌面页开始播某一段（状态机按它推进） */
  'player:started': { args: [report: StartedReport]; result: void }
  /** 调试面板：状态 */
  'player:status': { args: []; result: PlayerStatus }
  /** 调试面板的按钮（假事件不写库、不走事件总线） */
  'player:debug': { args: [action: PlayerDebugAction]; result: void }
  /** 导出播放记录（片段名、帧数、毫秒）到桌面，返回文件路径 */
  'player:export': { args: []; result: string | null }
  /** 首页的岛屿：当前时段的背景 + 待机；没有视频是 null */
  'player:home': { args: []; result: HomeMedia | null }
  /** 设置 → 桌面视频：三个场景的目录和检查结果 */
  'media:status': { args: []; result: MediaDirStatus[] }
  /** 选一个场景的目录（弹系统的选文件夹框）；取消了照旧返回状态 */
  'media:choose': { args: [scene: SceneId]; result: MediaDirStatus[] }
  /** 这个场景回到默认位置 */
  'media:reset': { args: [scene: SceneId]; result: MediaDirStatus[] }
  /** 首次启动向导（15 号）：要不要弹、每一步现在的情况 */
  'onboarding:get': { args: []; result: OnboardingView }
  /** 向导走完 / 跳过：以后不再自动弹 */
  'onboarding:finish': { args: [skipped: boolean]; result: OnboardingView }
  /** 导出验收记录（只有计数和状态）；note 是演示项目的代号；返回写好的文件路径 */
  'release:exportRecord': { args: [note: string | null]; result: string }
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
  'import:pickImage',
  'import:recognize',
  'import:warmup',
  'import:preview',
  'import:save',
  'import:discard',
  'import:getConfig',
  'import:setConfig',
  'todo:today',
  'todo:tasks',
  'todo:saveTask',
  'todo:deleteTask',
  'todo:check',
  'todo:uncheck',
  'todo:skip',
  'todo:finish',
  'schedule:get',
  'schedule:setConfig',
  'schedule:saveRoutine',
  'schedule:deleteRoutine',
  'reschedule:propose',
  'reschedule:confirm',
  'reschedule:keep',
  'reschedule:discard',
  'event:list',
  'reminders:list',
  'reminders:ack',
  'reminders:snooze',
  'reminders:getSettings',
  'reminders:setConfig',
  'reminders:testNotify',
  'import:aiRecognize',
  'chat:history',
  'chat:send',
  'chat:stop',
  'chat:card',
  'model:getConfig',
  'model:setConfig',
  'model:setKey',
  'model:clearKey',
  'model:test',
  'model:latency',
  'model:toolcheck',
  'persona:get',
  'persona:set',
  'memory:clearAll',
  'memory:memcheck',
  'desktop:hello',
  'desktop:stats',
  'desktop:openMain',
  'desktop:popup',
  'desktop:cards',
  'popup:get',
  'popup:resize',
  'popup:done',
  'dayflow:get',
  'onboarding:get',
  'onboarding:finish',
  'release:exportRecord',
  'probe:get',
  'probe:answer',
  'player:hello',
  'player:started',
  'player:status',
  'player:debug',
  'player:export',
  'player:home',
  'media:status',
  'media:choose',
  'media:reset',
] as const satisfies readonly IpcChannel[]

/** preload 暴露给页面的接口（window.gsd） */
export interface GsdApi {
  invoke<C extends IpcChannel>(
    channel: C,
    ...args: IpcInvokeMap[C]['args']
  ): Promise<IpcInvokeMap[C]['result']>
  /** 订阅主进程广播的事件；返回值是取消订阅的函数 */
  onEvent(handler: (event: AppEvent) => void): () => void
  /** 主进程让页面跳到某一页（点系统通知）；返回值是取消订阅的函数 */
  onNavigate(handler: (path: string) => void): () => void
  /** 聊天回复的流（9 号分支）；返回值是取消订阅的函数 */
  onChatStream(handler: (event: ChatStreamEvent) => void): () => void
  /** 拖进窗口的文件在本机的路径（课表导入用）；不是本机文件返回空字符串 */
  pathForFile(file: File): string
  /** 桌面窗口的消息（12 号分支）；返回值是取消订阅的函数 */
  onDesktop(handler: (event: DesktopEvent) => void): () => void
}
