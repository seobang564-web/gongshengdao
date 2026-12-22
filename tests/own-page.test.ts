/**
 * 哪些网页算应用自己的（own-page.ts）：页面只能读页面目录里的本机文件，不能换到别的网页，别的网页调不动主进程。
 * 判断松了是安全缺口，判断紧了页面自己的文件也会被拦、窗口一片空白，所以两头都测，Mac 和 Windows 的路径都测。
 * 在真的窗口里试见 scripts/security-check.mjs。
 */
import { describe, expect, it } from 'vitest'
import { format } from 'node:url'
import { isFileIn, isOwnPage } from '../app/main/own-page'

const MAC = '/Applications/共生岛.app/Contents/Resources/app.asar/out/renderer'
const WIN = 'C:\\Users\\小 明\\AppData\\Local\\Programs\\gongshengdao\\resources\\app.asar\\out\\renderer'
const MAC_URL = 'file:///Applications/%E5%85%B1%E7%94%9F%E5%B2%9B.app/Contents/Resources/app.asar/out/renderer'
const WIN_URL = 'file:///C:/Users/%E5%B0%8F%20%E6%98%8E/AppData/Local/Programs/gongshengdao/resources/app.asar/out/renderer'

/** 和 Electron 的 loadFile 一样拼出页面地址（它用旧的 url.format），再像浏览器那样规范化 */
const pageUrl = (dir: string, file: string) => new URL(format({ protocol: 'file', slashes: true, pathname: `${dir}/${file}`, hash: '/desktop' })).href

describe('页面目录里的文件：放行', () => {
  it.each([
    ['页面本身，带路由', `${MAC_URL}/index.html#/desktop`],
    ['脚本，带参数', `${MAC_URL}/assets/index-abc.js?v=1`],
    ['中文没有转义', `file://${MAC}/index.html`],
  ])('Mac：%s', (_, url) => expect(isFileIn(MAC, url, false)).toBe(true))

  it.each([
    ['页面本身，带路由', `${WIN_URL}/index.html#/popup`],
    ['盘符和大小写不一样', `${WIN_URL.replace('C:', 'c:').replace('AppData', 'APPDATA')}/index.html`],
  ])('Windows：%s', (_, url) => expect(isFileIn(WIN, url, true)).toBe(true))

  // 安装目录可以自己选，什么名字都可能有；短文件名（XIAOMI~1）在中文用户名的电脑上常见
  it.each(['共生岛 测试', 'XIAOMI~1', 'a[1]', '50% off', '100%', '#1', 'q?', "it's", 'a&b=c+d', '{x}^`'])('目录名是「%s」也认得自己的页面', (name) => {
    expect(isFileIn(`/opt/${name}/out/renderer`, pageUrl(`/opt/${name}/out/renderer`, 'index.html'), false)).toBe(true)
    if (name.includes('?')) return // Windows 的文件名不能有问号
    expect(isFileIn(`D:\\${name}\\out\\renderer`, pageUrl(`D:\\${name}\\out\\renderer`, 'index.html'), true)).toBe(true)
  })

  it('装在网络共享里', () => {
    expect(isFileIn('\\\\nas\\soft\\gsd\\out\\renderer', 'file://nas/soft/gsd/out/renderer/index.html', true)).toBe(true)
  })
})

describe('页面目录以外的：拦下', () => {
  it.each([
    ['系统文件', 'file:///etc/passwd'],
    ['名字开头一样的另一个目录', `${MAC_URL}-2/index.html`],
    ['应用自己的主进程代码', `${MAC_URL}/../main/index.js`],
    ['转义过的 ..', `${MAC_URL}/%2e%2e/main/index.js`],
    ['转义过的斜杠', `${MAC_URL}/..%2Fmain%2Findex.js`],
    ['目录本身', `${MAC_URL}/`],
    ['别的电脑', 'file://nas/share/a.html'],
  ])('Mac：%s', (_, url) => expect(isFileIn(MAC, url, false)).toBe(false))

  it.each([
    ['系统文件', 'file:///C:/Windows/win.ini'],
    ['名字开头一样的另一个目录', `${WIN_URL}-2/index.html`],
    ['转义过的反斜杠', `${WIN_URL}/..%5Cmain%5Cindex.js`],
    ['别的盘', 'file:///D:/a.html'],
    ['别的电脑', 'file://nas/share/a.html'],
    ['没有盘符', 'file:///etc/passwd'],
  ])('Windows：%s', (_, url) => expect(isFileIn(WIN, url, true)).toBe(false))

  it.each(['https://example.com/index.html', 'data:text/html,x', 'blob:file:///0b1c', 'about:blank', 'gsd-media://island/bg_night.mp4', '', '不是地址'])('不是本机文件：%s', (url) => {
    expect(isFileIn(MAC, url, false)).toBe(false)
    expect(isFileIn(WIN, url, true)).toBe(false)
  })
})

describe('是不是自己的页面', () => {
  const DIR = '/opt/gsd/out/renderer'
  it('平时：页面目录里的才算', () => {
    expect(isOwnPage(DIR, 'file:///opt/gsd/out/renderer/index.html#/todo')).toBe(process.platform !== 'win32')
    expect(isOwnPage(DIR, 'file:///opt/gsd/other.html')).toBe(false)
    expect(isOwnPage(DIR, 'http://localhost:5173/')).toBe(false)
  })
  it('开发时：开发服务器上的才算，地址只是开头像也不行', () => {
    const dev = 'http://localhost:5173'
    expect(isOwnPage(DIR, 'http://localhost:5173/#/todo', dev)).toBe(true)
    expect(isOwnPage(DIR, 'http://localhost:51730/', dev)).toBe(false)
    expect(isOwnPage(DIR, 'http://localhost:5173.example.com/', dev)).toBe(false)
    expect(isOwnPage(DIR, 'file:///opt/gsd/out/renderer/index.html', dev)).toBe(false)
    expect(isOwnPage(DIR, '', dev)).toBe(false)
  })
})
