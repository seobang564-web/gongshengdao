/**
 * 桌面播放器（13 号分支）：清单、状态机、帧的换算。主进程、页面、测试共用，纯逻辑。
 *
 *   manifest   读三个场景的 clips JSON，统一成 SceneManifest
 *   decision   状态机给播放器的「下一段」（Decision → Segment）、帧号与淡入淡出的换算
 *   island     岛屿状态机（位置 + 姿势 + 时段 + 事件队列）
 *   classroom  教室：伊蕾娜 B5 循环、老师 T1 / T2
 *   cabin      木屋：按 flow 走，B1 / D2 停下循环，B6 排队
 *   flow       14 号：日程状态 → 人物该在哪个场景
 *   protocol   主进程 ⇄ 桌面页的消息、调试面板看的状态
 */
export * from './manifest'
export * from './decision'
export * from './island'
export * from './classroom'
export * from './cabin'
export * from './flow'
export * from './protocol'
