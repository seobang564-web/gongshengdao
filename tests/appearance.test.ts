/** 外观设置的整理：数据库、IPC、localStorage 里读到的值都可能不对，不对就退回默认值。 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_APPEARANCE, THEME_CHOICES, normalizeAppearance } from '@shared/appearance'

describe('normalizeAppearance', () => {
  it('三种选择都原样留下', () => {
    for (const theme of THEME_CHOICES) expect(normalizeAppearance({ theme })).toEqual({ theme })
  })

  it.each([
    ['没设过（undefined）', undefined],
    ['null', null],
    ['不是对象', 'dark'],
    ['空对象', {}],
    ['主题不认识', { theme: 'sepia' }],
    ['主题不是字符串', { theme: 1 }],
  ])('不对的退回默认值（跟随系统）：%s', (_name, value) => {
    expect(normalizeAppearance(value)).toEqual(DEFAULT_APPEARANCE)
  })

  it('多出来的字段丢掉（比如旧版本存过的背景颜色）', () => {
    expect(normalizeAppearance({ theme: 'dark', tint: '#112233' })).toEqual({ theme: 'dark' })
  })
})
