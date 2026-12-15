/**
 * 窗口里有哪些页：左边栏的四个大栏目，和「设置」里面的各个分页。
 *
 * 设置里还没做的分页先显示空壳：标题 + 说明这一页由哪个分支来做（编号和名字见 docs/05_Global_Plan_Tasks/功能分支.md）。
 * 某个分支做到自己那一页时：写好组件，把这里对应一项的 component 换成它，删掉 branch / todo。
 */
import type { Component } from 'vue'
import type { IconName } from './components/AppIcon.vue'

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

export interface SettingsPage {
  /** /settings/ 后面的那一段，也是分页的顺序 */
  path: string
  title: string
  summary: string
  /** 页面组件；不写就显示空壳 */
  component?: () => Promise<Component>
  branch?: string
  todo?: string[]
  /** 只在开发版 / GSD_DESKTOP_DEBUG=1 时显示（看 player:status 的 debug） */
  debugOnly?: boolean
}

export const SETTINGS_PAGES: SettingsPage[] = [
  {
    path: 'appearance',
    title: '外观',
    summary: '浅色还是深色，桌面卡片放哪个角。',
    component: () => import('./settings/AppearancePage.vue'),
  },
  {
    path: 'term',
    title: '学期与节次',
    summary: '今天是第几周、每节课几点上，课表靠它换算成具体时间。',
    component: () => import('./settings/TermPage.vue'),
  },
  {
    path: 'import',
    title: '课表导入',
    summary: '导入课表时要不要让 AI（通义千问）再认一遍、标出和本地识别不一致的地方。',
    component: () => import('./settings/ImportSettingsPage.vue'),
  },
  {
    path: 'override',
    title: '调课',
    summary: '停课、改时间、改教室、补课的记录，每条可以单独撤销。',
    component: () => import('./settings/OverridePage.vue'),
  },
  {
    path: 'routine',
    title: '作息',
    summary: '起床、睡觉、吃饭的时间和缓冲，排程只往这些时间以外的空档里排。',
    component: () => import('./settings/RoutinePage.vue'),
  },
  {
    path: 'reminders',
    title: '提醒',
    summary: '上课、阶段开始前提醒，阶段结束问进度，截止风险多久提醒一次。',
    component: () => import('./settings/ReminderPage.vue'),
  },
  {
    path: 'model',
    title: '模型密钥',
    summary: 'DeepSeek 和通义千问的 API 密钥（只加密存在这台电脑上）、模型名和测试连接。',
    component: () => import('./settings/ModelPage.vue'),
  },
  {
    path: 'persona',
    title: '人物',
    summary: '聊天对象（伊蕾娜、Alice 老师）和记忆：删除全部记忆。',
    component: () => import('./settings/PersonaPage.vue'),
  },
  {
    path: 'assets',
    title: '资源目录',
    summary: '岛屿、教室、木屋三个场景的视频放在哪个文件夹（视频不随安装包分发）。',
    component: () => import('./settings/MediaPage.vue'),
  },
  {
    path: 'player',
    title: '桌面播放器',
    summary: '调试：看状态机在播什么、手动触发事件、切时段和场景、自动验收。',
    component: () => import('./settings/PlayerDebugPage.vue'),
    debugOnly: true,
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
