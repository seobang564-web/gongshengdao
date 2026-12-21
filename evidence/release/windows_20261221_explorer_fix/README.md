# 资源管理器重启崩溃的修复与复测（2026-12-21）

Windows 测试那边基于 1005 版定位并修好，源码审过后合入（提交 `fix(desktop): 资源管理器重启时主进程不再崩溃…`）。时间：报告北京时间，`timeline.jsonl` UTC。

| 文件 | 内容 |
|---|---|
| `资源管理器修复复测报告.md` | 测试者的报告（原样）：原因、修法、复测 |
| `old-crash.txt`、`old01.txt`、`before-wm.txt` | 修复前：旧打包版在隔离桌面结束壁纸父进程时复现 `0xc000041d`（偏移 `0x12592e4`），消息跟踪只有 `WM_NCDESTROY` |
| `release02.log` | 修复后隔离桌面 6 轮（5 次强制结束父进程 + 1 次正常关闭）：都恢复，最慢 4.75 秒，每轮核对进程存活和窗口层级 |
| `live.log`、`timeline.jsonl`、`restart.json`、`tree.json`、`after.json`、`card.json` | 真实桌面：重启资源管理器（PID 12588 → 31212），共生岛 PID 5932 一直不变，4.15 秒后重新嵌入，1920×1080 四边 0 偏移、在图标层下面；之后 24 fps；桌面待办卡勾选、确认、B3 欢呼 |
| `tests.log`、`typecheck.log` | Windows 上的类型检查和测试（1108 过、10 跳过——没装 `.venv` 的那几组） |

Mac 上合入后 `npm test` 1117 通过、2 跳过，typecheck 通过。
