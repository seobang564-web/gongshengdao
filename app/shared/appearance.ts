/**
 * 外观设置：浅色 / 深色 / 跟随系统。主进程、页面、测试共用。
 * 颜色是设计稿定死的两套（见 app/renderer/src/styles.css），不提供换色。
 * 存在 settings 表的 ui.appearance 里；页面另外在 localStorage 里留一份，只为了启动时不闪一下。
 */

export const THEME_CHOICES = ['system', 'light', 'dark'] as const
export type ThemeChoice = (typeof THEME_CHOICES)[number]

export interface Appearance {
  theme: ThemeChoice
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system' }

/** settings 表里的键 */
export const APPEARANCE_KEY = 'ui.appearance'

/** 把读到的值（数据库、IPC、localStorage 里来的，都不能全信）整理成合法的外观设置，不合法就用默认值 */
export function normalizeAppearance(v: unknown): Appearance {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  return {
    theme: THEME_CHOICES.includes(o.theme as ThemeChoice) ? (o.theme as ThemeChoice) : DEFAULT_APPEARANCE.theme,
  }
}
