/**
 * 6-debug-start.bat：带调试菜单启动装好的共生岛（GSD_DESKTOP_DEBUG=1）。托盘里多出「调试」：显示帧率、模拟电池、导出性能记录。
 * 第 3 轮复测锁屏、资源管理器重启、全屏暂停时用；导出的性能记录在桌面「共生岛性能记录_<时间>.json」。
 * 数据还是正式的那份（不另开数据目录），只是多了调试菜单。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { findApp } from './lib.mjs'

const exe = findApp(process.argv[2])
if (!exe) {
  console.log('没找到装好的共生岛（%LOCALAPPDATA%\\Programs\\…\\gongshengdao.exe），先装安装包。')
  process.exit(1)
}
const running = () => /gongshengdao\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq gongshengdao.exe'], { encoding: 'utf8' }).stdout ?? '')
const rl = createInterface({ input: process.stdin, output: process.stdout })
while (running()) await rl.question('共生岛还开着：从托盘图标右键 → 退出共生岛，然后按回车…')
rl.close()
spawn(exe, [], { env: { ...process.env, GSD_DESKTOP_DEBUG: '1' }, detached: true, stdio: 'ignore' }).unref()
console.log(`已启动（带调试菜单）：${exe}\n托盘图标右键 → 调试 → 显示帧率 / 导出性能记录。这个窗口可以关了。`)
