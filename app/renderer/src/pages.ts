/**
 * 窗口里有哪些页：左边栏的四个大栏目，和「设置」里面的各个分页。
 *
 * 还没做的页先显示空壳：标题 + 说明这一页由哪个分支来做（编号和名字见 docs/05_Global_Plan_Tasks/功能分支.md）。
 * 某个分支做到自己那一页时：写好组件，把这里对应一项的 component 换成它，删掉 branch / todo。
 */
import type { Component } from 'vue'
import type { IconName } from './components/AppIcon.vue'

/** 空壳页的说明 */
export interface Stub {
  title: string
  /** 一句话说明这一页管什么 */
  summary: string
  /** 由哪个分支实现 */
  branch: string
  /** 到时候这一页上会有什么 */
  todo: string[]
}

export interface NavItem {
  path: string
  title: string
  icon: IconName
}

/** 左边栏，顺序就是显示的顺序 */
export const MAIN_NAV: NavItem[] = [
  { path: '/', title: '我的岛屿', icon: 'home' },
  { path: '/todo', title: '今日待办', icon: 'todo' },
  { path: '/timetable', title: '课程表', icon: 'timetable' },
  { path: '/settings', title: '设置', icon: 'settings' },
]

export const TODO_STUB: Stub = {
  title: '今日待办',
  summary: '今天要做的事：作业、每日必做、可调整的活动，自动排进没课的时间里。',
  branch: '4 号 feat/scheduler、5 号 feat/todo',
  todo: ['录入任务（三类、耗时、能不能分段）', '自动排程，录入或勾选后重排', '勾选完成、截止风险提示'],
}

export const TIMETABLE_STUB: Stub = {
  title: '课程表',
  summary: '一周的课。导入一张课表截图或照片，核对后就能用；也可以手动录入。',
  branch: '2 号 feat/timetable-core（周视图、手动录入）、8–10 号（识别与核对）',
  todo: ['课表周视图和手动录入', '导入课表图片 → 识别 → 核对页', '调课记录'],
}

export interface SettingsPage {
  /** /settings/ 后面的那一段，也是分页的顺序 */
  path: string
  title: string
  summary: string
  /** 页面组件；不写就显示空壳 */
  component?: () => Promise<Component>
  branch?: string
  todo?: string[]
}

export const SETTINGS_PAGES: SettingsPage[] = [
  {
    path: 'appearance',
    title: '外观',
    summary: '浅色还是深色。',
    component: () => import('./settings/AppearancePage.vue'),
  },
  {
    path: 'term',
    title: '学期与节次',
    summary: '今天是第几周、每节课几点上，课表靠它换算成具体时间。',
    branch: '2 号 feat/timetable-core',
    todo: ['学期起始周：填「今天是第几周星期几」', '10 节课的起止时间（第 5、9 节单独填）'],
  },
  {
    path: 'override',
    title: '调课',
    summary: '停课、改时间、改教室、补课的记录，每条可以单独撤销。',
    branch: '3 号 feat/course-override',
    todo: ['调课记录列表', '撤销单条记录'],
  },
  {
    path: 'routine',
    title: '作息',
    summary: '起床、睡觉、吃饭的时间和缓冲，排程只往这些时间以外的空档里排。',
    branch: '5 号 feat/todo',
    todo: ['作息时间窗口', '课前课后缓冲', '提醒的最短间隔'],
  },
  {
    path: 'model',
    title: '模型密钥',
    summary: 'DeepSeek 和通义千问的 API 密钥，只加密存在本机。',
    branch: '12 号 feat/llm-client',
    todo: ['填写和清除密钥（safeStorage 加密）', '测试连接'],
  },
  {
    path: 'persona',
    title: '人物',
    summary: '聊天对象：伊蕾娜和老师。',
    branch: '17 号 feat/persona',
    todo: ['两张人设卡', '切换对话对象的方式'],
  },
  {
    path: 'assets',
    title: '资源目录',
    summary: '岛屿、教室、木屋三个场景的视频放在哪个文件夹（视频不随安装包分发）。',
    branch: '20 号 feat/clip-player',
    todo: ['选择资源目录', '检查三份片段清单是否齐全'],
  },
  {
    path: 'diag',
    title: '诊断',
    summary: '应用骨架是否正常：版本、数据库、识别服务、事件。',
    component: () => import('./settings/DiagPage.vue'),
  },
]

/** 点「设置」先打开哪一页 */
export const DEFAULT_SETTINGS_PATH = '/settings/appearance'
