/**
 * 课表导入（8 号分支）的数据结构：识别服务返回什么、草稿课程长什么样、核对页的状态。
 * 这个目录页面和主进程共用，不引用 Node 或 electron。
 */

/** 图上的矩形 [x, y, 宽, 高]，坐标在识别服务输出的 normalized.jpg（校正 + 缩放到宽 2000 后的图）上 */
export type Box = [number, number, number, number]

/** 一行文字（同一格里的文字块已合并成行） */
export interface TextLine {
  text: string
  /** 识别置信度 0–1 */
  conf: number
  box: Box
}

/** 识别服务切出的一个单元格。row / col 是行线 / 列线下标的闭区间；第 r 行在 rowLines[r] 和 rowLines[r+1] 之间 */
export interface RecCell {
  id: string
  box: Box
  row: [number, number]
  col: [number, number]
  lines: TextLine[]
}

/** 识别服务 timetable.recognize 的返回（services/ocr/timetable/recognize.py） */
export interface Recognition {
  version: number
  image: {
    /** 识别服务写在本次导入临时目录里的文件名；没给目录时是 null */
    file: string | null
    width: number
    height: number
    /** 判断是照片 */
    photo: boolean
    /** 做了透视校正 */
    warped: boolean
    srcWidth: number
    srcHeight: number
  }
  /** grid：按表格线切格；cluster：单元格不到 20 个，按文字块坐标聚类 */
  method: 'grid' | 'cluster'
  grid: { rowLines: number[]; colLines: number[]; cellCount: number }
  cells: RecCell[]
  /** grid 时是不在任何格子里的文字（标题、备注）；cluster 时是整图的全部文字块 */
  blocks: TextLine[]
  /** cluster 时的彩色卡片框（App 截图），没有就是空 */
  cards: Box[]
  warnings: string[]
  timing: { preprocessMs: number; gridMs: number; ocrMs: number }
}

/** 草稿课程的四个字段 */
export type Field = 'name' | 'teacher' | 'weeksText' | 'room'
export const FIELDS: Field[] = ['name', 'teacher', 'weeksText', 'room']
/** AI 核验还会比星期和节次 */
export type CheckField = Field | 'time'

/** 草稿从哪来 */
export type DraftSource = 'grid' | 'cluster' | 'vlm' | 'manual'

/** AI 核验对这一条的结论（见 crosscheck.ts） */
export interface AiCheck {
  /** match：AI 也认出了这门课（values 是 AI 的说法）；local_only：AI 没看到；ai_only：只有 AI 认出（这条草稿就是 AI 给的） */
  status: 'match' | 'local_only' | 'ai_only'
  values?: { name: string; teacher: string; weeksText: string; room: string; weekday: number; startPeriod: number; endPeriod: number }
}

/** 核对页上的一条课（一门课的一个上课时段） */
export interface Draft {
  /** 核对页里的唯一标识（d1、d2…），不是数据库 id */
  key: string
  source: DraftSource
  /** 原图上对应的格子 / 卡片 / 文字范围；手动加的、AI 给的是 null */
  box: Box | null
  weekday: number
  startPeriod: number
  endPeriod: number
  name: string
  teacher: string
  weeksText: string
  room: string
  /** 各字段的识别置信度；null = 没有（手动加的、AI 给的、这一项本来就没识别到） */
  conf: Record<Field, number | null>
  /** 自动纠正过的地方，给人看的说明（「教室里的 O 当成 0」） */
  fixes: string[]
  /** 用户改过的字段（改过的字段不再因为置信度标黄） */
  edited: CheckField[]
  /** 点「确认无误」时这条的内容签名；内容再变，确认就失效（见 review.ts 的 signature） */
  confirmedSig: string | null
  ai?: AiCheck
}

/** 识别 → 草稿的结果 */
export interface ParseResult {
  /** vlm：本地识别和聚类都失败，用的是 AI 的结果 */
  method: 'grid' | 'cluster' | 'vlm' | 'failed'
  drafts: Draft[]
  /** 要用户点「知道了」才能保存的全局提示（表头没认出、无边框按位置推的…） */
  warnings: string[]
  /** 失败时的原因（method = failed） */
  failure?: string
  /** 表格里出现的最大节次（节次设置不够时提示） */
  maxPeriod: number
}

/** 保存方式：替换现有课表 / 追加到现有课表（课表本来是空的时两者一样） */
export type ImportMode = 'replace' | 'append'

/** 设置 → 课表导入（settings 表 import.config） */
export interface ImportConfig {
  /** 导入时用 AI 核验（会把课表图片发给通义千问）；默认关 */
  aiCheck: boolean
  /** 用户在说明弹窗里同意上传的时刻（毫秒）；没同意过是 null。没同意时 aiCheck 不生效 */
  aiConsentAt: number | null
}

export const DEFAULT_IMPORT_CONFIG: ImportConfig = { aiCheck: false, aiConsentAt: null }

/** 页面交给主进程识别的图：本机文件路径（选文件、拖进来），或粘贴的图片字节 */
export type ImportInput =
  | { path: string; mode?: 'auto' | 'photo' | 'screenshot' }
  | { bytes: Uint8Array; type: string; mode?: 'auto' | 'photo' | 'screenshot' }

/**
 * AI 核验这次怎么样了
 *   off          设置里没开
 *   unavailable  开了，但 AI 接口还没接上（9 号分支接通义千问）或没填密钥
 *   done         核验过了
 *   failed       调用失败（没网、超时、输出不合格），只用本地结果
 */
export type AiStatus = { state: 'off' | 'unavailable' | 'done' } | { state: 'failed'; message: string }

export type ImportErrorCode = 'service_down' | 'deps_missing' | 'bad_image' | 'failed'

/** import:recognize 的结果 */
export type ImportView =
  | {
      ok: true
      sessionId: string
      /** normalized.jpg 的 data URL（左边原图，框的坐标就在这张图上） */
      imageUrl: string | null
      image: { width: number; height: number; photo: boolean; warped: boolean }
      method: ParseResult['method']
      drafts: Draft[]
      warnings: string[]
      failure?: string
      maxPeriod: number
      ai: AiStatus
      /** 识别耗时（毫秒），诊断用 */
      ms: number
    }
  | { ok: false; code: ImportErrorCode; message: string }
