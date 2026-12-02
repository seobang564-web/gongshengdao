/**
 * 课表导入（8 号分支）的纯逻辑：识别结果 → 草稿、标黄规则、AI 核验对比、和已有课表合并、准确率。
 * 页面和主进程共用，不引用 Node 或 electron。各文件开头有详细说明；整体流程见 docs/04_Harness/课表导入说明.md。
 */
export * from './types'
export * from './text'
export * from './fields'
export * from './draft'
export * from './grid'
export * from './cluster'
export * from './parse'
export * from './review'
export * from './score'
export * from './vlm'
export * from './crosscheck'
export * from './merge'
