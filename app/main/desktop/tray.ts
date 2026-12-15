/**
 * 托盘菜单（12 号分支，ADR-008 第 6 节）：鼠标转发失效时所有功能仍然能从这里用。
 * Windows 在任务栏右下角，Mac 在菜单栏。图标是程序画的（小岛 + 一棵树），不用图片文件。
 */
import { Menu, nativeImage, Tray, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import { CARD_CORNERS, CORNER_TEXT, type CardCorner } from '@shared/desktop'

export interface TrayState {
  /** 贴在桌面上（false = 普通窗口） */
  onDesktop: boolean
  /** 这个系统能不能贴桌面 */
  canDesktop: boolean
  paused: boolean
  /** 嵌不进去时的原因（显示在菜单和提示里） */
  fallbackReason: string | null
  /** 调试菜单：模拟电池、显示帧率、导出性能记录 */
  debug: boolean
  fakeBattery: boolean
  showStats: boolean
  /** 14 号：卡片放在哪个角 */
  corner: CardCorner
}

export interface TrayActions {
  open(path: string): void
  setOnDesktop(on: boolean): void
  setPaused(on: boolean): void
  setFakeBattery(on: boolean): void
  setShowStats(on: boolean): void
  setCorner(c: CardCorner): void
  exportTimeline(): void
  quit(): void
}

export class AppTray {
  private tray: Tray

  constructor(private actions: TrayActions) {
    this.tray = new Tray(trayIcon())
    this.tray.setToolTip('共生岛')
    // Windows 上左键单击托盘图标直接打开主窗口；Mac 上点击就是弹菜单
    if (process.platform === 'win32') this.tray.on('click', () => actions.open('/'))
  }

  update(s: TrayState): void {
    const a = this.actions
    const items: MenuItemConstructorOptions[] = [
      { label: '打开共生岛', click: () => a.open('/') },
      { label: '今日待办', click: () => a.open('/todo') },
      { label: '设置', click: () => a.open('/settings') },
      { type: 'separator' },
      {
        label: process.platform === 'darwin' ? '岛屿贴在桌面上' : '岛屿嵌在桌面壁纸上',
        type: 'checkbox',
        checked: s.onDesktop,
        enabled: s.canDesktop,
        click: (item) => a.setOnDesktop(item.checked),
      },
      { label: '暂停动画', type: 'checkbox', checked: s.paused, click: (item) => a.setPaused(item.checked) },
      {
        label: '卡片位置',
        submenu: CARD_CORNERS.map((c) => ({ label: CORNER_TEXT[c], type: 'radio' as const, checked: s.corner === c, click: () => a.setCorner(c) })),
      },
    ]
    if (s.fallbackReason) items.push({ label: `没能贴到桌面：${s.fallbackReason}`, enabled: false })
    if (s.debug) {
      items.push({
        label: '调试',
        submenu: [
          { label: '模拟电池供电', type: 'checkbox', checked: s.fakeBattery, click: (item) => a.setFakeBattery(item.checked) },
          { label: '显示帧率', type: 'checkbox', checked: s.showStats, click: (item) => a.setShowStats(item.checked) },
          { label: '导出性能记录', click: () => a.exportTimeline() },
        ],
      })
    }
    items.push({ type: 'separator' }, { label: '退出共生岛', click: () => a.quit() })
    this.tray.setContextMenu(Menu.buildFromTemplate(items))
    this.tray.setToolTip(s.fallbackReason ? `共生岛（普通窗口：${s.fallbackReason}）` : '共生岛')
  }

  destroy(): void {
    this.tray.destroy()
  }
}

/** 画托盘图标：32×32（@2x），小岛 + 一棵树。Mac 用黑色模板图（跟着菜单栏变色），Windows 用草绿 */
function trayIcon(): NativeImage {
  const N = 32
  const mac = process.platform === 'darwin'
  const [r, g, b] = mac ? [0, 0, 0] : [0x4a, 0x7a, 0x3a]
  const buf = Buffer.alloc(N * N * 4)
  const inside = (x: number, y: number) => {
    const island = ((x - 16) / 14) ** 2 + ((y - 25) / 8) ** 2 <= 1 && y <= 27
    const crown = (x - 19) ** 2 + (y - 10) ** 2 <= 30
    const trunk = x >= 17.5 && x <= 20 && y >= 12 && y <= 20
    return island || crown || trunk
  }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // 4×4 超采样抗锯齿
      let hit = 0
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) hit++
      const a = Math.round((hit / 16) * 255)
      const i = (y * N + x) * 4
      // BGRA，预乘 alpha
      buf[i] = Math.round((b * a) / 255)
      buf[i + 1] = Math.round((g * a) / 255)
      buf[i + 2] = Math.round((r * a) / 255)
      buf[i + 3] = a
    }
  }
  const img = nativeImage.createFromBitmap(buf, { width: N, height: N, scaleFactor: 2 })
  if (mac) img.setTemplateImage(true)
  return img
}
