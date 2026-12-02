/**
 * 聊天（9 号分支）的纯逻辑：类型、模型配置、人设卡、规则、日程快照、上下文拼装。
 * 页面和主进程共用，不引用 Node 或 electron。整体说明见 docs/04_Harness/聊天接入说明.md。
 */
export * from './types'
export * from './model'
export * from './persona'
export * from './rules'
export * from './snapshot'
export * from './context'
export * from './tools'
export * from './duration'
export * from './promise'
export * from './toolcheck'
