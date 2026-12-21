/**
 * 3-collect.bat：把这台 Windows 上跑出来的结果打成一个 zip，传回 Mac。
 * 包括 results\（每一步的日志、汇总、smoke、识别服务自检、抓包）和 evidence\（各分支 evidence:* 在 Windows 上写的文件）。
 * 桌面上「共生岛验收记录」「共生岛播放器验证」两个文件夹（安装版导出的）有的话也带上。
 * 不带安装包本身、不带视频、不带数据库。
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { RESULTS, ROOT, stamp } from './lib.mjs'

const staging = join(ROOT, 'build', 'collect')
rmSync(staging, { recursive: true, force: true })
mkdirSync(staging, { recursive: true })
if (existsSync(RESULTS)) cpSync(RESULTS, join(staging, 'results'), { recursive: true })
if (existsSync(join(ROOT, 'evidence'))) cpSync(join(ROOT, 'evidence'), join(staging, 'evidence'), { recursive: true })
// 托盘「导出性能记录」写在桌面上的 共生岛性能记录_<时间>.json（第 3 轮锁屏 / 资源管理器重启 / 全屏复测）
for (const desk of [join(homedir(), 'Desktop'), join(homedir(), 'OneDrive', 'Desktop'), join(homedir(), 'OneDrive', '桌面')]) {
  if (!existsSync(desk)) continue
  for (const f of readdirSync(desk)) {
    if (/^共生岛性能记录_.*\.json$/.test(f)) {
      mkdirSync(join(staging, 'desktop', 'perf'), { recursive: true })
      cpSync(join(desk, f), join(staging, 'desktop', 'perf', f))
    }
  }
}
for (const d of ['共生岛验收记录', '共生岛播放器验证']) {
  for (const desk of [join(homedir(), 'Desktop'), join(homedir(), 'OneDrive', 'Desktop'), join(homedir(), 'OneDrive', '桌面')]) {
    const src = join(desk, d)
    if (existsSync(src)) cpSync(src, join(staging, 'desktop', d), { recursive: true })
  }
}
const zip = join(ROOT, `gsd-results-${stamp()}.zip`)
const r = spawnSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${staging}\\*' -DestinationPath '${zip}' -Force`], { stdio: 'inherit' })
if (r.status !== 0 || !existsSync(zip)) {
  console.log('打包失败：直接把 build\\collect 文件夹压缩一下发回来也行')
  process.exit(1)
}
console.log(`\n打好了：${zip}（${Math.round(statSync(zip).size / 1024)} KB）\n用微信发回 Mac 就行。`)
spawnSync('explorer', ['/select,', zip])
