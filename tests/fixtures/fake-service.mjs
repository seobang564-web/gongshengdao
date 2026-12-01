/**
 * 测试用的假服务：和 services/ocr/rpc.py 说同一种协议，多了几个用来制造故障的方法。
 * 真的 Python 服务不该有「崩溃」「装死」这种方法，所以故障场景用它来测。
 *
 * 启动参数
 *   --exit-at-start   还没发 ready 就退出（模拟启动就崩）
 *   --never-ready     启动了但一直不发 ready
 * 方法
 *   ping    原样带回 echo
 *   crash   立刻退出，不回响应
 *   hang    收到了但永远不回
 *   pid     返回进程号（用来确认重启以后换了一个进程）
 */
import { createInterface } from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--exit-at-start')) process.exit(3)

const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n')
if (!args.includes('--never-ready')) {
  send({ event: 'ready', service: 'fake', version: '9.9.9', python: null, protocol: 1 })
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'ping') send({ id, ok: true, result: { pong: true, echo: params?.echo } })
  else if (method === 'pid') send({ id, ok: true, result: { pid: process.pid } })
  else if (method === 'crash') process.exit(7)
  else if (method === 'hang') return
  else send({ id, ok: false, error: { code: 'method_not_found', message: '没有这个方法：' + method } })
})
