/**
 * 哪些网页算“应用自己的”（项目报告 3.4 节，scripts/security-check.mjs 在真的窗口里试）。
 *
 * 打包后的页面用 file:// 打开，而 Electron 默认让 file:// 页面读本机任意文件（官方安全清单第 18 条）。
 * 所以不能看到 file:// 就当成自己人，只认页面目录（out/renderer）里的文件。三个地方用它：
 *   - 页面要读本机文件：不在页面目录里的拦掉（index.ts 的 webRequest）；
 *   - 页面要跳转：不是自己的页面不许去（index.ts 的 will-navigate）；
 *   - 主进程收到调用：不是自己的页面发来的不理（ipc.ts）。
 * 以后页面要显示本机别处的文件，让主进程读了再给（视频走 gsd-media 协议，课表图走 data 地址），不要直接写 file://。
 */
import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * url 是不是 dir 里面的文件。换成路径再比，不直接比地址：同一个路径在地址里有好几种写法（中文、空格、~、[ 转不转义），
 * Windows 上还不分大小写。判断错了页面自己的文件也会被拦，窗口就是空白的。
 */
export function isFileIn(dir: string, url: string, windows = process.platform === 'win32'): boolean {
  const path = windows ? win32 : posix
  let file: string
  try {
    // Electron 的 loadFile 不转义目录名里单独的 %，先补成 %25，不然 fileURLToPath 会报错
    file = fileURLToPath(url.replace(/%(?![0-9a-f]{2})/gi, '%25'), { windows })
  } catch {
    return false // 不是 file://，或者藏着转义过的斜杠（%2F、%5C）
  }
  const rel = path.relative(dir, file)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

/** url 是不是应用自己的页面：开发时页面在开发服务器上（devUrl），平时是页面目录里的文件 */
export function isOwnPage(dir: string, url: string, devUrl?: string): boolean {
  if (!devUrl) return isFileIn(dir, url)
  try {
    return new URL(url).origin === new URL(devUrl).origin
  } catch {
    return false
  }
}
