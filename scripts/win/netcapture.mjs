/**
 * 5-netcapture.bat：Windows 上真网络抓包（15 号分支，SPEC-0-3）。不用装软件、不要管理员：
 *   - 用 Chromium 自带的 NetLog 启动装好的共生岛（--log-net-log，默认模式不记请求体、认证头和 Cookie）；
 *   - 同时每秒用 PowerShell 的 Get-NetTCPConnection 记共生岛各进程（含识别服务 gsd-ocr.exe）连了哪些地址；
 *   - 按提示分三段操作：空闲 → 导入一张课表（AI 核验关着）→ 和伊蕾娜聊两句 → 退出；
 *   - 结束后用 scripts/netlog-analyze.mjs 出 results\netcapture\spec_0_3_win.json（只有域名、次数、字节数）。
 * 原始的 NetLog 和连接记录也留在 results\netcapture\raw\（只传回 Mac，不进仓库）。
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { RESULTS, ROOT } from './lib.mjs'

const OUT = join(RESULTS, 'netcapture')
const RAW = join(OUT, 'raw')
mkdirSync(RAW, { recursive: true })
const rl = createInterface({ input: process.stdin, output: process.stdout })
const ask = (s) => rl.question(`\n>>> ${s}\n（做完按回车）`)

function findApp() {
  if (process.argv[2] && existsSync(process.argv[2])) return process.argv[2]
  const base = join(process.env.LOCALAPPDATA ?? '', 'Programs')
  if (existsSync(base)) {
    for (const d of readdirSync(base)) {
      const exe = join(base, d, 'gongshengdao.exe')
      if (existsSync(exe)) return exe
    }
  }
  const unpacked = join(ROOT, 'dist', 'installer', 'win-unpacked', 'gongshengdao.exe')
  return existsSync(unpacked) ? unpacked : null
}

const running = () => /gongshengdao\.exe/i.test(spawnSync('tasklist', ['/FI', 'IMAGENAME eq gongshengdao.exe'], { encoding: 'utf8' }).stdout ?? '')

const exe = findApp()
if (!exe) {
  console.log('没找到装好的共生岛（%LOCALAPPDATA%\\Programs\\…\\gongshengdao.exe）。先装安装包，或者把 gongshengdao.exe 的路径拖到这个窗口后面再运行。')
  process.exit(1)
}
console.log(`共生岛：${exe}`)
console.log('\n开始前请确认：')
console.log('  1. 共生岛已经完全退出（托盘图标右键 → 退出共生岛）')
console.log('  2. 设置 → 课表导入 里「AI 核验」是关着的（这次要证明关着时导入不上传图片）')
console.log('  3. 设置 → 模型密钥 里已经填了 DeepSeek 或通义千问的密钥（聊天那一步要真的连模型）')
console.log('  4. 手边准备一张课表截图')
await rl.question('\n准备好了按回车开始…')
while (running()) await rl.question('共生岛还开着：从托盘退出以后按回车…')

const netlog = join(RAW, 'netlog.json')
const tcpFile = join(RAW, 'tcp.jsonl')
const poller = `
$out = '${tcpFile.replace(/'/g, "''")}'
while ($true) {
  $p = Get-Process -Name gongshengdao,gsd-ocr -ErrorAction SilentlyContinue
  if ($p) {
    $names = @{}; foreach ($x in $p) { $names[[int]$x.Id] = $x.ProcessName }
    $c = Get-NetTCPConnection -OwningProcess ($p | ForEach-Object { $_.Id }) -ErrorAction SilentlyContinue |
      Where-Object { $_.RemoteAddress -notin @('0.0.0.0','::','127.0.0.1','::1') -and $_.RemotePort -ne 0 }
    $t = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
    foreach ($x in $c) { (@{ t = $t; proc = $names[[int]$x.OwningProcess]; ip = $x.RemoteAddress; port = $x.RemotePort; state = "$($x.State)" } | ConvertTo-Json -Compress) | Add-Content -Path $out -Encoding UTF8 }
  }
  Start-Sleep -Milliseconds 1000
}`
const ps = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', poller], { stdio: 'ignore', windowsHide: true })
const app = spawn(exe, [`--log-net-log=${netlog}`], { stdio: 'ignore', detached: false })
const phases = []
let t = Date.now()
const mark = (name) => {
  const now = Date.now()
  phases.push({ name, start: t, end: now })
  t = now
}

await ask('共生岛正在打开。等主窗口出来、首页画面稳定以后（约 10 秒）')
mark('idle')
await ask('现在导入一张课表：左边「课程表」→「导入课表」→ 选那张截图 → 等识别完、核对页出来（不用保存）')
mark('import')
await ask('现在在右边聊天框里和伊蕾娜说两句话，等她回完')
mark('chat')
await ask('从托盘退出共生岛（托盘图标右键 → 退出共生岛）')
for (let i = 0; i < 20 && running(); i++) await new Promise((r) => setTimeout(r, 500))
mark('quit')
ps.kill()
if (!app.killed && running()) app.kill()
writeFileSync(join(RAW, 'phases.json'), JSON.stringify(phases, null, 2))

// 连接记录里的 IP → 域名（系统 DNS 缓存）
const dnsFile = join(RAW, 'dns.json')
spawnSync(
  'powershell',
  [
    '-NoProfile',
    '-Command',
    `$m=@{}; Get-DnsClientCache -ErrorAction SilentlyContinue | Where-Object { $_.Data } | ForEach-Object { $m["$($_.Data)"] = $_.Entry }; $m | ConvertTo-Json -Compress | Out-File -Encoding utf8 '${dnsFile.replace(/'/g, "''")}'`,
  ],
  { stdio: 'ignore' },
)

const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'netlog-analyze.mjs'), netlog, tcpFile, join(RAW, 'phases.json'), dnsFile, join(OUT, 'spec_0_3_win.json')], {
  encoding: 'utf8',
})
process.stdout.write(r.stdout ?? '')
process.stdout.write(r.stderr ?? '')
console.log(`\n结果：${join(OUT, 'spec_0_3_win.json')}\n下一步：3-collect.bat 把结果打包发回来`)
rl.close()
