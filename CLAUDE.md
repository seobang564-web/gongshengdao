# 共生岛 · 功能开发说明

> 给做**功能开发**（课表、排程、聊天、桌面播放器）的对话看。美术（建模、动画、渲染）另有交接文档 `docs/04_Harness/交接文档_claude.md`，两边讲的不一样时，**功能开发以本文为准**。
> 更新：2026-12-22（全仓库文档核对了一遍；上一次是 12-21，15 号分支 `feat/release`：Windows 安装包、首次启动向导、导出验收记录、Windows 实机验收、资源管理器重启的崩溃修复；1–15 号全部完成）。

## 1. 先读什么
| 要做的事 | 读 |
|---|---|
| 开一个新分支 | `docs/05_Global_Plan_Tasks/功能分支.md`：15 个分支各做什么、验收、依赖、顺序 |
| 判断做完没有 | `docs/02_规约/验收规约.md`（SPEC 编号；中途的调整汇总在 ADR-011）；任务状态在 `docs/05_Global_Plan_Tasks/Tasks.md` |
| 接播放器、状态机 | `docs/04_Harness/播放器接入说明.md`、`木屋室内接入说明.md` |
| 课表导入、接 AI 核验 | `docs/04_Harness/课表导入说明.md`、`docs/03_ADR/ADR-010_课表识别引擎.md` |
| 调模型、接聊天、工具调用、记忆、主动消息、人设 | `docs/04_Harness/聊天接入说明.md`（工具调用见第 5 节，记忆与主动消息见第 6 节） |
| 桌面窗口 | `docs/03_ADR/ADR-008_桌面层窗口.md`（「实机验证结果」一节有 Windows 上各轮的结果）；下面第 5 节「桌面窗口」 |
| 为什么这样选型 | `docs/03_ADR/`（数据库访问见 ADR-009） |

## 2. 工作方式
- **一个功能一个分支**，名字用 `功能分支.md` 里的，从最新的 `main` 切出。
- **先给方案，用户同意后再写代码。** 下载（含 `npm install` 新依赖）、提交、推送之前先问。
- 做完的标准：对应规约通过 → 证据放 `evidence/<分支名>/` 并登记到 `evidence/README.md` → `Tasks.md` 改 ✅ → 合并回 `main`。
- 提交信息 `<类型>(<范围>): <说明>`，类型 feat / fix / docs / test / chore / refactor。
- 开发在 Mac 上做，**目标平台是 Windows**。路径用 `path.join`，不写死分隔符；文本一律 UTF-8；涉及窗口、子进程、打包的改动要在 Windows 上跑过才算数，没跑过就在 `Tasks.md` 里写明。

## 3. 命令
```bash
npm run dev         # 开发：热更新
npm test            # Vitest 全部测试
npm run typecheck   # 主进程 + 渲染进程类型检查
npm run smoke       # 构建后真的启动一遍，共 20 项：窗口 / 数据库 / Python 互通 / 课表 / 调课 / 排程 / 待办 / 重排 / 提醒 / 课表导入 / 聊天 / 工具调用 / 记忆 / 桌面窗口 / 播放器 / 首页视频 / 一天的流程 / 首次启动向导与验收记录 / 事件 / 日志
npm run evidence:timetable   # 课表测试 + 逐条结果写进 evidence/timetable_core/
npm run evidence:override    # 调课测试 + SPEC-TM-3 逐步结果写进 evidence/course_override/
npm run evidence:scheduler   # 排程测试 + SPEC-SC-1 对拍、固定用例、200 组统计写进 evidence/scheduler/
npm run evidence:todo        # 待办测试 + 全流程记录、SPEC-0-4 断网结果写进 evidence/todo/
npm run evidence:reschedule  # 重排确认测试 + SPEC-SC-6 逐步结果写进 evidence/reschedule_confirm/
npm run evidence:reminders   # 提醒测试 + 各场景时间线写进 evidence/reminders/
npm run evidence:import      # 课表导入测试 + 合成集 / 真实集准确率、SPEC-TT-5/6 写进 evidence/timetable_import/（要 .venv）
npm run evidence:chat        # 聊天测试 + SPEC-0-3 抓包、SPEC-AI-5 切换时间线写进 evidence/chat/（本机假接口，不连外网）
npm run evidence:chat-tools  # 工具调用测试 + SPEC-SC-5 / AI-2 话术结果、话术集组成写进 evidence/chat_tools/（本机假接口）
npm run evidence:memory     # 记忆 / 主动消息 / 人设测试 + SPEC-AI-3、向量阈值标定写进 evidence/memory/（本机假接口；标定要 .venv 和向量模型）
npm run evidence:desktop    # 桌面层测试（布局判断、真机窗口树、假 Win32 嵌入、暂停、鼠标转发、看门狗）写进 evidence/desktop_window/
npm run evidence:player     # 播放器测试（清单、状态机 SPEC-DS-9 场景、1 万步长跑、主进程服务、资源库）写进 evidence/player/；
                            # 加 -- --real 再用本机真视频按原速跑一遍自动验收（约 6 分钟，开一个普通窗口，别挡住它）
npm run evidence:dayflow    # 一天的流程测试（日程状态、场景串联 + 1 万步长跑、DayFlowService、桌面纯逻辑、气泡、播放器）写进 evidence/day_flow/；
                            # 加 -- --real 用真视频跑自动验收（13 号 15 步 + 14 号「一天」8 步，约 11 分钟）
node scripts/pack-win.mjs   # 在 Mac 上打 Windows x64 免安装测试包 dist/gsd-desktop-test-win-x64.zip（下载 Electron win32 zip，约 160 MB）；
                            # 加 --asar 只重打 app.asar，另出 dist/gsd-desktop-update.zip（约 1 MB，解压到旧包上覆盖）
.venv/bin/python services/ocr/tools/fetch_embed_model.py  # 下载 bge-small-zh-v1.5（ONNX fp32，约 95 MB）到主目录 .models/，对 sha256（要联网，先问用户）
node scripts/reminder-demo.mjs  # 手动演示：临时数据启动应用，马上弹截止风险系统通知（先 npm run build）
node scripts/pack-src.mjs       # 打源码包给 Windows：dist/gsd-src-<日期>.zip（带 bge 模型和头像，约 100 MB）；--update 不带模型，几 MB，覆盖到旧的源码文件夹上
npm run build && node scripts/security-check.mjs   # 页面安全检查：22 项模拟攻击，写进 evidence/security/（约 20 秒，会开窗口；改了窗口、页面协议、CSP、IPC、模型设置之后要跑）；WebRTC、DNS 预解析两项已知拦不下（标了 known，不影响退出码）
node scripts/ocr-selftest.mjs <gsd-ocr.exe> <bge 目录> <输出.json>   # 识别服务自检（打包版或 --python 源码），和 Mac 录好的结果比格数、行数
node scripts/netlog-analyze.mjs <netlog> <tcp.jsonl> <phases> <dns> <输出>   # Windows 抓包分析（SPEC-0-3）：按阶段数域名、请求、上传字节
```
- `npm run smoke` 默认把结果写进 `evidence/app_scaffold/`；设 `GSD_SMOKE_OUT=evidence/<目录>` 改地方，`GSD_SMOKE_SHOTS=/,/timetable,/settings/term` 另外截这些页。
- Node 24；Python 3.9 以上（本机 `.venv` 和 Windows 打包环境用的是 3.13）。识别服务的骨架只用标准库；**课表识别要仓库主目录的 `.venv`**（`python3 -m venv .venv && .venv/bin/pip install -r services/ocr/requirements.txt`，约 300 MB，worktree 共用主目录这一份）。没装时服务照样起来，只有导入报「缺依赖」，`npm test` 里真识别的那组测试跳过。
- **记忆的向量模型**（11 号）：bge-small-zh-v1.5 放仓库主目录 `.models/bge-small-zh-v1.5/`（worktree 共用，不进 Git，用上面的 `fetch_embed_model.py` 下载），在识别服务里用 `.venv` 现有的 onnxruntime 跑，没加依赖。没有模型时记忆照样整理，合并 / 检索退回字的二元组，`npm test` 里真模型的两项跳过；`GSD_EMBED_MODEL` 可以指定别的目录。
- 环境变量：`GSD_PYTHON` 指定 Python 解释器（不设就按 `app/main/ocr-python.ts`：本目录 `.venv` → worktree 主目录 `.venv` → 系统 python3）；`GSD_IMPORT_DATASET` 指定真实课表测试集（默认 `~/Desktop/共生岛/课表测试集`）；`GSD_USER_DATA` 指定数据目录（数据库和日志），调试时用它避开正式数据；`GSD_RECORD_DIR`「导出验收记录」写到哪（不设：打包版写桌面「共生岛验收记录」，开发版写数据目录的 `records/`）。
- 桌面窗口（12 号）：`GSD_DESKTOP=wallpaper|mac-desktop|window` 强制模式（开发默认普通窗口，打包版默认贴桌面）；`GSD_FORWARD=synthetic` 换鼠标转发方式；`GSD_MEDIA_DIR` 视频目录（13 号起按场景找：设置 → 资源目录 > `GSD_MEDIA_DIR/<island|classroom|cabin>`（岛屿也可以就是它本身）> 默认 Windows `D:\gsd_island|gsd_classroom_v2|gsd_cabin\output\video`、Mac `~/Desktop/共生岛/视频/<场景>`，岛屿没有就用静帧）；`GSD_PLAYER_ACCEPTANCE=<目录>` 或 `--player-acceptance` 只开桌面窗口跑一遍播放器自动验收后退出；`GSD_DESKTOP_DEBUG=1` 托盘里显示调试菜单；`GSD_WATCHDOG=0|1` 关掉看门狗 / 非壁纸模式也开；`GSD_PROBE=1` 或 `--desktop-probe` 打开实机验证工具（`--probe-only=explorer,scale` 只做几步）；`GSD_POPUPS=1` 普通窗口模式下也用浮层窗口（14 号，smoke 用）。
- 模型密钥不在任何环境变量和文件里：用户自己在 设置 → 模型密钥 填（`npm run dev`）。真实调用只在用户填了密钥以后才有：设置页的测试（测试连接、首字耗时、工具调用话术、记忆测试）、真聊天（含摘要、记忆整理、主动消息）、课表 AI 核验 /「用 AI 识别」；`npm test` / smoke 都用本机假接口 `app/main/llm/fake-server.ts`。

## 4. 目录
```
app/main/        主进程。index.ts 入口；db/ 数据库与迁移；log/ 日志；events.ts 事件总线；own-page.ts 哪些地址算应用自己的页面；
                 ocr-bridge.ts 识别服务的桥；ipc.ts IPC 通道；smoke.ts 启动验证；todo.ts 待办（改库 + 重排）；
                 reschedule.ts 重排确认（出方案不写库，确认才写）；reminders.ts 提醒调度（每 30 秒按现在的状态算到点的）；
                 timetable-import.ts 课表导入（会话、临时目录、AI 核验接口）；ocr-python.ts 开发时用哪个 Python；
                 chat.ts 聊天（存记录、拼上下文、模型 ⇄ 工具往返、嘴上答应重新生成、流式推给页面、摘要）；
                 chat-tools.ts 聊天的 6 个工具（执行、卡片、撤销）；toolcheck/ 工具调用话术集与跑分；
                 memory.ts 记忆（停 10 分钟整理、合并、检索、删除全部）；embedder.ts 识别服务里的向量模型；proactive.ts 主动消息（排队、关心类节流、接 7 号 writer）；
                 memcheck.ts SPEC-AI-3 的场景（假接口测试和开发版真模型共用）；llm/ 模型调用层（client 主备切换、sse、keys 密钥、
                 models 设置页后台、vlm 课表多模态、latency 首字耗时、fake-server 测试用假接口）；
                 desktop/ 桌面窗口（12 号）：index.ts DesktopService；host.ts 建窗、嵌入、自检、重嵌；embed.ts 嵌入流程；
                 win32.ts 唯一碰 Win32 的文件（koffi.ts 按需加载）；mac.ts CoreGraphics；forwarder.ts 鼠标转发；monitor.ts 遮挡与省电；
                 tray.ts 托盘；relaunch.ts + watchdog.ts 看门狗；probe.ts 实机验证工具；popup.ts 桌面图标上面的浮层窗口（14 号）
                 player/ 播放器（13 号）：service.ts PlayerService、media.ts 资源库 + gsd-media 协议、acceptance.ts 自动验收；
                 dayflow.ts 一天的日程状态（14 号，DayFlowService，变了发 schedule_state）；
                 release.ts 首次启动向导的状态、导出验收记录（15 号，ReleaseService）；quit.ts 退出流程（停识别服务 → 关数据库 → 退出）
app/preload/     只暴露 window.gsd（invoke / onEvent / onNavigate / onChatStream / onDesktop / pathForFile）
app/renderer/    Vue 3 页面，一个主窗口：左边栏（我的岛屿 / 今日待办 / 课程表 / 设置）｜中间的页面｜右边的聊天
                 src/pages.ts 页面表；src/pages/ 大栏目的页；src/settings/ 设置里的分页；
                 src/components/ 标志、图标、小枝、草丛、聊天面板、待办卡、任务表单、临时活动表单、重排确认卡片（三行内容在 ProposalRows）、聊天卡片 ChatCard、提醒条；settings/PersonaPage.vue 设置 → 人物（选人物、记忆个数、删除全部记忆、开发版记忆测试）
                 src/timetable.ts、src/todo.ts、src/reschedule.ts、src/reminders.ts、src/chat.ts 页面这头的课表 / 待办 / 重排确认 / 提醒 / 聊天状态
                 pages/DesktopPage.vue 桌面窗口的页（#/desktop：视频、卡片、头顶气泡、帧率叠层）；pages/PopupPage.vue 桌面浮层（#/popup，14 号）；
                 pages/ImportPage.vue 课表核对页；pages/WelcomePage.vue 首次启动向导（#/welcome，15 号）+ components/ChibiGuide.vue；src/player/ClipPlayer.ts 页面播放器（13 号）、SyncLoop.ts 首页两个视频一起循环；
                 components/GoodnightCard.vue 晚安卡；src/desktop-bubble.ts 头顶气泡；pages/ProbePanel.vue 验证面板（#/probe）；
                 src/desktop-input.ts 鼠标兜底的合成事件；路由 meta.bare 的页不带左边栏和聊天
                 public/local/ 只放本机的素材（头像），不进仓库
app/shared/      主进程、页面、测试共用：events.ts 事件，ipc.ts 通道和类型；release.ts 应用 id、向导步骤、验收记录的纯逻辑（15 号）；appearance.ts 外观设置；
                 timetable/ 课表的纯逻辑（周次位图、教学周、节次、按天查课、调课叠加与检查、录入检查）
                 schedule/ 排程的纯逻辑（空闲时段、三轮排程、截止风险、独立校验器、录入检查、临时活动、冲突检测）
                 todo/ 待办的纯逻辑（一段的状态、截止标注、待办卡拼装、任务列表汇总）
                 reschedule/ 重排确认的纯逻辑（改动的种类、方案对比、三行卡片文案）
                 reminders/ 提醒的纯逻辑（到点判断、截止风险档位与间隔、睡觉时段、暂停时刻、设置检查、固定模板）
                 chat/ 聊天的纯逻辑（模型配置与检查、人设卡、规则、日程快照、上下文拼装、流式事件；10 号的工具定义 tools.ts、耗时解析 duration.ts、嘴上答应检测 promise.ts、话术跑分 toolcheck.ts）
                 memory/ 记忆的纯逻辑（抽取结果校验、合并去重、检索打分、写进上下文）；proactive/ 主动消息的纯逻辑（跟进 / 问候的时机、模板、事由）
                 timetable-import/ 课表导入的纯逻辑（表头、字段解析、坐标聚类、标黄、AI 核验对比、合并、准确率）
                 desktop/ 桌面窗口的纯逻辑（窗口树判断布局、嵌入样式与校验、坐标与 cover 裁切、遮挡与暂停、鼠标转发状态机、模式选择、浮层位置）
                 player/ 播放器的纯逻辑（清单、三个场景的状态机、flow.ts 日程 → 该在哪个场景）；dayflow/ 日程状态的纯函数（14 号）
services/ocr/    Python 识别服务。rpc.py 通信层；main.py 登记方法；timetable/ 课表识别（预处理、切格、OCR 引擎）；memory/ 向量化（WordPiece 分词、bge-small-zh）；
                 tools/make_synthetic.py 合成课表、fetch_embed_model.py 下载向量模型；tests/ Python 单元测试；requirements.txt 锁死的依赖；gsd-ocr.spec + requirements-build.txt PyInstaller 打包（15 号）
tests/           Vitest；fixtures/ 放测试数据和假服务；helpers/ 测试共用的环境（假时钟、假向量器、排程数据生成）
scripts/         开发辅助脚本：smoke.mjs、各 *-evidence.mjs；pack-win.mjs 在 Mac 上打 Windows 免安装测试包（12–14 号用）；pack-src.mjs 打源码包；
                 win/ Windows 上装依赖 / 验证 / 打安装包 / 收结果 / 抓包的批处理（15 号）；ocr-selftest.mjs、netlog-analyze.mjs、make-icon.cjs
electron-builder.yml、build/   Windows 安装包配置、应用图标（15 号）
docs/、evidence/ 文档、评测证据（索引在 evidence/README.md）
blender/         美术流水线（功能开发不动）
```

## 5. 约定（后面的分支都要守）
### 事件
- 跨模块的事件只有四种：`reminder`、`task_done`、`deadline_risk`、`schedule_state`，结构定在 `app/shared/events.ts`。
- 发事件用主进程的 `EventBus.emit()`；它会自动广播给所有窗口，页面用 `window.gsd.onEvent()` 收。
- 要改事件名或字段：连同 `isAppEvent`、所有用到的地方、测试一起改。`task_done` 这个名字还对应木屋 `clips_cabin.json` 里 B6 的 `trigger`。
- 事件里的时刻一律是毫秒时间戳，id 是数据库里的整数主键。
- `reminder` / `deadline_risk` 由 7 号的提醒调度发，都带 `reminderId`（reminder 表的 id，点「知道了」用）；`deadline_risk` 另有 `gapMinutes`、`overdue`；`reminder.ref.kind` 有 `course_slot` / `course_override`（补课）/ `schedule_block`。睡觉时段里这两种事件都不发。

### 数据库
- 只通过 `app/main/db/` 的 `Db` 接口访问，`app/` 里别处不直接 `import 'node:sqlite'`（`scripts/reminder-demo.mjs` 这种不进应用的演示脚本例外）。
- 加表、改表：在 `app/main/db/migrations/` 加一个新编号的 `.sql`（`002_xxx.sql`…）。**已经合并进 main 的迁移文件不能再改**；两个分支同时加了同一个编号，后合并的那个改号。
- 迁移文件里不写 `BEGIN` / `COMMIT`；新表都加 `STRICT`。
- 模型密钥不进 `settings` 表（9 号分支用 safeStorage）。

### 日志
- 用 `createLogger({ dir, name })`，`name` 只用 `main` / `ocr` / `llm` 三个（日志规范第 4 节）。
- 写法 `log.info('模块', '发生了什么', { 字段 })`。密钥、聊天内容、课表图片不能进日志：记录器会把名字像 key / token / secret / password 的字符串打码，把 `content` / `messages` / `prompt` / `text` / `reply` / `image` 只记成长度——但别依赖它兜底，**不该记的东西就不要传进去**，尤其不要拼进消息文字里。

### IPC
- 页面里没有 Node。要让页面调主进程：在 `app/shared/ipc.ts` 的 `IpcInvokeMap` 和 `IPC_CHANNELS` 各加一行，再到 `app/main/ipc.ts` 注册处理函数。
- 页面只能直接读页面目录（`out/renderer`）里的本机文件，别的 `file://` 请求一律拦下（`own-page.ts`，12-22）；页面不能换到别的网页，别的网页发来的调用主进程不理。要显示本机别处的文件，让主进程读了再给（视频走 `gsd-media://`，图片用 data 地址），不要在页面里直接写 `file://`。`defaultSession.webRequest.onBeforeRequest` 一个 session 只能有一个监听，已经被它占用，要加规则就加在同一处。
- 页面不能开新窗口，网页链接也不交给系统浏览器（12-22，`index.ts` 的 `prepareWindow`：`setWindowOpenHandler` 一律 `deny`；主进程里没有 `shell.openExternal`）：数据写在地址里交给浏览器，就等于发出去了。以后真要打开网页，地址只能是主进程自己定的，不能用页面传来的。
- 还没堵住的两条路（项目报告 3.4 节，`security-check.mjs` 里标了 known）：WebRTC（`RTCPeerConnection`）和 `<link rel="dns-prefetch">` 不归 CSP 管，页面里要是有恶意脚本，能用它们往外发数据。12-22 在单独的测试窗口里试过几种办法，都堵不全：CSP 的 `webrtc 'block'`、关 Blink 功能、断网模拟都不起作用；`setWebRTCIPHandlingPolicy('disable_non_proxied_udp')` 只挡 UDP；再给页面的 session 配一个不通的代理能挡住 TCP，但 WebRTC 还会去解析服务器的域名；在 preload 里删掉接口，空白的内嵌框架里还拿得到。`--blink-settings=dnsPrefetchingEnabled=false` 能关掉 DNS 预解析。都没有改进应用。

### 课表（2 号分支定的）
- 日期是当地日历上的 `'YYYY-MM-DD'`，钟点是 `'HH:MM'`，都不是时刻、不存毫秒时间戳；「今天」用 `todayOf(new Date())` 在调用方取。和事件里的毫秒时间戳是两回事。
- 周次位图：第 n 周 ⇔ 第 n−1 位（第 1 周是最低位），共 20 位。解析、格式化、判断都用 `@shared/timetable` 的 `parseWeeks` / `formatWeeks` / `hasWeek`，别自己写；解析失败（`ok: false`）就是核对页要标黄的「周次解析失败」。
- 一天几节不固定（4–14，默认 10，用户学校 11 节），节次表的行数就是节数；别写死 10。
- 编辑课程时已有的上课时段保留原 id（调课记录指向 `course_slot.id`）。
- 查某天的课只走 `getDay(db, 日期)` / `timetable:day`，结果已经叠加了调课；`getDay(db, 日期, { withOverrides: false })` 是原课表。页面里要算别的日子用 `coursesOnDate(日期, timetableSource)`（`timetable.ts` 里的 `timetableSource` 带着全部调课记录），和主进程同一套。
- `DayInfo.courses` 是这天实际要上的课（排程、冲突检测只看它）；`DayInfo.removed` 是本来有、被停课或调走的课（只给界面划掉显示）。`DayCourse.override` 说明被哪条调课动过（`from` 调之前、`to` 调到哪）；补课的 `slotId` 是 `null`。

### 调课（3 号分支定的）
- 表 `course_override`（迁移 003）。不改原课表，查某天时按 id 顺序叠加：停课、改时间（可跨天、可顺带改教室）、改教室、补课。撤销 = 删掉这条记录。
- 一节课一天只能有一条（唯一索引 `slot_id, date`）；新时间存节次，不存钟点。课表改了周次或学期后对不上的记录标「已失效」、不叠加；删课 / 删时段时记录跟着删；有调课用到的节次不能被减掉。
- 页面和聊天加、撤销调课都走重排确认（6 号，见下面「重排确认」）；库层只走 `app/main/db/overrides.ts`：`previewOverride`（检查 + 前后对比 + 撞课警告，不写库，给 10 号的待确认卡片）、`addOverride(db, 输入, { replace?, origin: 'chat' })`、`removeOverride`（返回被删的那条）、`listOverrides`。纯逻辑（`planOverride`、`describeOverride`、`findClashes`、`overrideProblem`）在 `@shared/timetable`，6 号检测调课冲突用 `findClashes`。
- 改了调课以后页面调 `reloadTimetable()`；调课页每次打开都重读。聊天里（10 号）加 / 撤销调课时，主进程在聊天流里推 `changed: ['todo', 'timetable']`，页面自己重读。
- 页面这头的课表状态在 `app/renderer/src/timetable.ts`：改了课、学期、节次以后调 `reloadTimetable()`，自己查某一天的组件看 `timetableVersion` 重查。

### 排程（4 号分支定的）
- 表（迁移 004）：`task`（三类任务）、`routine`（作息固定项，默认是开题 4.3 的四项）、`schedule_block`（排程块）、`daily_reduction`（已同意的每日必做减量）。作息窗口和缓冲在 settings 的 `schedule.config`（`getScheduleConfig` / `setScheduleConfig`），默认值见 `DEFAULT_SCHEDULE_CONFIG`。
- 排程块存「日期 + 当天第几分钟」（`start_min` / `end_min`，0–1440），不存钟点、不存时间戳；`planned` 过了结束时间就是「等待反馈」，不单独存。
- 算法是 `@shared/schedule` 的 `planSchedule(input)` 纯函数：「现在」（`Now` = 日期 + 分钟）和每天的课程都由调用方传入，函数里没有 `Date`、随机数。要哪几天的课问 `planHorizon`。改算法后跑 `npm run evidence:scheduler`，200 组随机测试和固定用例都要过。
- 三轮顺序是截止优先：作业（按截止从早到晚）→ 每日必做 → 可调整活动（只排今天）。只排当前时刻之后：已勾选的和已开始的块不动，其余还没开始的 `planned` 块每次重排重新算——排出来时间没变的保留原 id，挪了的删掉、新的插入（5 号改的）。块的 id 只增不复用（迁移 005），旧 id 只会「找不到」，不会指到别的段。会往后排到最晚的作业截止日（最多 14 天），未来几天的块也写库。
- 写库只走 `app/main/db/schedule.ts`：`saveTask` / `saveRoutine` 不自动重排，存完调 `replan(db, toNow(new Date()))`。会挪动已有安排的改动不要直接 `replan`，走 6 号的 `RescheduleService`。
- 放不下的不丢：`unplaced`（原因 `no_room` / `no_contiguous` / `overdue`）；每日必做放不下给 `suggestions`（减量建议，不生效，同意后 `setReduction`）。截止风险看 `risks`：`shortfall`（按这次排程截止前还差多少，> 0 就是风险，`deadline_risk` 事件的 `shortfallMinutes` 用它）、`gap`（开题 4.8 的公式，提醒文案用）。
- 勾选一段在 `TodoService`（5 号，见下一节）。剩余耗时 = 还没勾的部分；过了时间没勾的块算「已安排」（不重复排、也不自动顺延）。
- 要判断一个排程结果对不对，用 `checkPlan(input, result)`（独立的逐分钟校验器），别再写一套。

### 今日待办（5 号分支定的）
- 录入、修改、删除、勾选、作息设置一律走主进程的 `TodoService`（`app/main/todo.ts`）：每个改动都是「一个事务里改库 + `replan`」，事务提交后再发事件。别的分支（10 号聊天工具、14 号桌面卡片）要改任务也调它，别直接 `saveTask` 再自己 `replan`。
- 页面走 `todo:*`（`today` / `tasks` / `saveTask` / `deleteTask` / `check` / `uncheck` / `skip` / `finish`）和 `schedule:*`（`get` / `setConfig` / `saveRoutine` / `deleteRoutine`）；页面这头的状态在 `app/renderer/src/todo.ts`，操作完调 `reloadTodo()`。
- 勾选（`check`）：块改 `done`；作业 / 可调整活动的 `remaining_min` 扣掉这段（每日必做不扣，按天算）；**每勾一段发一次 `task_done`**（`source: 'card'`，人物欢呼 / 木屋 B6）。剩余扣到 0 → 返回 `askFinished`，页面弹「整个写完了吗」。撤销勾选（`uncheck`）把分钟加回来，不发事件。
- 「整个写完了吗」（`finish`）：写完了 → 任务 `done`、还没勾的段删掉；剩余没扣完就说写完了（任务列表的「标记完成」）也算完成一项，发一次 `task_done`；扣到 0 那次已经发过，不重复。还有剩余 N 分钟 → `remaining_min = N`，回到排程队列。没回答的任务停在「待确认」（= active、非每日必做、剩余 0，不单独存），卡片和任务列表里都能再答。
- 等待反馈（过了结束时间没勾）由 `blockState()` 按时间推出来；「没做」（`skip`）删掉这段，分钟回队列。系统不会自己认定做完、不会顺延。
- 放不下、减量建议、截止风险不进库：`TodoService` 记最近一次排程结果（启动时、跨天时、每次改动都重排一次）。减量要走 6 号的确认卡片（`reduce_daily` 方案），确认了才写 `daily_reduction`（`TodoService.acceptReduction` 只留给测试）。
- 课表、学期、节次（批量设置）改了以后，`ipc.ts` 里直接 `todo.replan()`；调课走 6 号的方案 → 确认。
- 首页「今日安排」、待办卡都读 `todo:today`；桌面上的待办卡（14 号）用的也是 `components/TodoCard.vue`。

### 重排确认（6 号分支定的）
- 凡是会挪动已有安排的改动都先出「方案」，用户确认才生效（开题 4.6、5.4）。改动有六种（`@shared/reschedule` 的 `Change`）：`add_event` / `remove_event`（临时活动）、`add_override` / `remove_override`（调课）、`reduce_daily`（每日必做当天减量）、`resolve`（标红的段重新安排）。
  任务的录入 / 修改 / 勾选、作息设置、改课表 / 学期 / 节次**不**走这个流程，照 5 号直接重排（用户 12-02 定的）。
- 主进程 `app/main/reschedule.ts` 的 `RescheduleService`：
  - `propose(改动, { origin })`：在 `db.peek`（一定回滚的保存点）里写改动 → 重排 → 和库里现在的块比，返回方案，**库里什么都不变**。方案存内存，id 是随机 UUID，1 小时过期，最多 20 个。
  - `confirm(id)`：按现在重算，和方案一样才写（改动 + 重排一个事务，走 `TodoService.commit`）；不一样返回 `{ ok: false, reason: 'stale', proposal: 新方案 }`；找不到是 `expired`。返回的 `applied` 带新加的 `eventId` / `overrideId`（10 号一键撤销用）。
  - `keep(id)`：「暂不调整」——改动照写，方案里要挪 / 删的块钉住（`schedule_block.pinned = 1`），以后每次重排都当保留块；减量、重新安排的暂不调整什么都不写。
  - `discard(id)`：放弃，什么都不写。
- 方案的 `needsConfirm = false`（什么都不用挪）时页面直接 `confirm`；10 号的 add_event 没冲突时也这样当新增类处理，有冲突、report_course_change、reduce_daily 出卡片。卡片文案用 `proposalLines(方案)`（原安排 / 中间一行 / 建议调整 / 底部提醒），页面卡片和聊天回复用同一套。
- 临时活动存表 `event`（迁移 006，日期 + 'HH:MM' 起止，不跨午夜）；`buildPlanInput` 把它放进每天的 `extra`，结束后留 `afterOther` 缓冲。库层 `listEvents` / `addEvent` / `removeEvent` 在 `db/schedule.ts`，但页面和聊天加删活动都走方案。
- 冲突不存库，用 `findConflicts(排程输入)` 算：没做完、没过结束时间的块和课程 / 作息 / 活动（含缓冲）重叠。`todo:today` 的每段带 `pinned`、`conflict`（待办卡标红，钉住的有「重新安排」按钮），另带今天的 `events`。钉住的块要等勾选、没做或「重新安排」才松开。
- 页面这头在 `app/renderer/src/reschedule.ts`：`submitChange(改动)`（= `proposeChange` + `present`）返回用户最后的选择；要挪时 App.vue 里的 `RescheduleCard` 弹出来（全局一张）。IPC：`reschedule:propose / confirm / keep / discard`、`event:list`（`override:add` / `override:remove`、`todo:acceptReduction` 已删掉）。

### 提醒（7 号分支定的）
- 主进程 `app/main/reminders.ts` 的 `ReminderService`，**不排定时器，而是每 30 秒（以及启动、`powerMonitor` 的 resume / unlock-screen）调一次 `tick()`**：读今天的课（`getDay`）、昨天和今天的块、`TodoService.lastPlan().risks`、已经发过的去重键，交给纯函数 `dueReminders`（`@shared/reminders`）算出到点的，写 `reminder` 表（迁移 007）后再发事件。时钟可注入，测试直接拨。
- 规则：上课前 `classLead`（默认 10）分钟、阶段开始前 `blockLead`（默认 5）分钟，开始后 5 分钟还没发就不发；阶段结束 10 分钟没勾问进度，结束 2 小时后不补问，**每段只问一次**（不推断做完、不顺延）；截止风险间隔 = max(> 24 h 每 3 h / 6–24 h 每 1 h / ≤ 6 h 每 30 min, `riskMinInterval`)，第一次马上发，过了截止只说一次（`deadline_overdue`）。
- 去重键：`class:日期:s时段id或o调课id:开始分钟`、`block_start:块id`、`progress:块id`、`overdue:任务id:截止`；块被挪会换新 id，调课改时间会换键，都按新时间再提醒。过期的不补、发过的不重发，所以重启、睡眠唤醒后不会补出一堆；风险最多来一条。
- 「知道了」（`ack`）只把那一条标成已读，**不解除风险**；「暂停」（`snooze(任务, 'tonight' | 'morning')`）只对这个作业：今晚 = 今天 `eveningAt`（默认 19:00，过了就没有这个选项），明早 = 下一次作息的「几点开始安排」；暂停到点马上发一次。状态在表 `risk_alert`（作业删了跟着删）。
- 睡觉时段 = 作息里「几点以后不再安排」→「几点开始安排」（用户 12-02 定的，不单独设）：上课 / 阶段 / 问进度只记 `quiet = 1`，不发事件、不弹；截止风险顺延到起床只发一次。桌面的晚安卡见「一天的流程与桌面卡片」一节（14 号）。
- 系统通知只有截止风险发（Electron `Notification`，点了打开今日待办，走 `NAVIGATE_CHANNEL` / `window.gsd.onNavigate`），其余只在应用内显示。设置在 settings 表 `reminders.config`（`validateReminderConfig` / `normalizeReminderConfig`），页面是设置 → 提醒（含「试发一条系统通知」）。
- 文案：`ReminderWriter.compose(草稿)`，默认是固定模板 `templateWriter`；11 号起 `index.ts` 里 `reminders.setWriter(proactive.writer)`：先发模板，人物说完再改写库里的 body（见「记忆与主动消息」；上课、阶段开始仍是模板）。草稿只有结构化数据（`ReminderDraft`）。
- 页面：`components/ReminderBar.vue`（今日待办页、首页）、左边栏「今日待办」上的个数，状态在 `src/reminders.ts`；IPC `reminders:list / ack / snooze / getSettings / setConfig / testNotify`。`list()` 只给还有意义的：上课 / 阶段开始的过了开始 30 分钟消失，问进度的块勾了 / 没做了就消失，风险每个作业只留最新一条、风险解除就消失。
- 日志只记种类、id、是否 quiet、是否发了通知，不记课程名、任务名和提醒的话。

### 课表导入（8 号分支定的）
- 分工：**Python 只管「图 → 格子和文字」**（`timetable.recognize`，坐标都在校正后的 `normalized.jpg` 上），**文字是什么意思全在 TS**（`@shared/timetable-import`：表头、字段、聚类、标黄、合并，纯函数）。周次只用 `parseWeeks`，Python 里不写第二套。
- OCR 引擎只在 `services/ocr/timetable/engine.py` 出现（RapidOCR，ADR-010）；依赖第一次识别时才 import。确定性：固定线程、置信度 4 位小数，同一张图两次结果逐字节一致——改识别后跑 `npm run evidence:import` 看 `determinism.json`。
- 主进程 `ImportService`（`app/main/timetable-import.ts`）：一次导入一个会话，临时目录 `userData/import/<id>/`，保存 / 取消 / 1 小时过期 / 启动时删掉；**原图和识别结果都不留**。识别失败不抛错，返回 `{ ok: false, code }`（`deps_missing` / `service_down` / `bad_image` / `failed`）。
- 标黄规则在 `review.ts`（置信度 < 0.85、周次解析失败、同时段周次重叠，加重复、AI 不一致、只有一边认出、不合法）；「确认无误」记内容签名，改了就作废；有没解除的就不能保存。页面和测试用同一个 `reviewState`。
- 保存：`applyImport(db, CourseInput[], 'replace' | 'append')` 一个事务；替换时按课程名对上的课、星期 + 节次相同的时段保留原 id（调课记录还在），其余删掉（调课跟着删，确认框写条数）。保存后 `todo.replan()`。
- AI 核验（用户 12-02 定：本地为主 → AI 核验 → 用户定）：设置 `import.config` 的 `aiCheck` 默认关，打开必须带 `aiConsentAt`（主进程也查）；9 号已接上 `ImportService.setVlm(fn)`，按 `vlm.ts` 的 `VLM_PROMPT` / `parseVlmJson` 固定格式。没接上 / 失败时只用本地结果。
- 日志只记方法、格数、条数、耗时，不记识别出来的字和图片。
- 测试夹具 `tests/fixtures/timetable-import/`：4 张合成课表图（程序画的，没有真实信息）+ 真值 + 录好的识别结果（`*.rec.json`）；识别服务的输出变了就重录（对夹具里的图调 `timetable.recognize`，把返回的结果存成同名的 `.rec.json`；没有现成的脚本）。真实课表和标注放仓库外，不进 Git。

### 聊天（9 号分支定的）
- 调模型只走 `LlmClient.chat(req)`（`app/main/llm/client.ts`，OpenAI 兼容，默认流式）：DeepSeek 为主、通义千问为备；没填密钥的那家跳过，连不上 / 非 2xx / 10 秒没首字 / 流断了或停住 10 秒 → 换下一家；都不行 → `offline`，调用方给 `PersonaCard.offline` 固定回复。用户中止不切换。`purpose` 只用来记日志（`chat` / `summary` / `vlm` / `test` / `latency` / `reminder` / `memory`）。别的分支别自己 `fetch` 模型。
- 密钥：`KeyStore`（`app/main/llm/keys.ts`）用 safeStorage 加密存 `userData/model-keys.json`；**不进 settings 表、日志、仓库，也不回给页面**（页面只看到 `hasKey` 布尔值）。加密不可用就不保存。模型名、地址在 settings 的 `model.config`（`validateModelConfig`，只收 https，本机地址可 http）。
- **密钥跟着接口地址走**（12-22）：保存时记下当时地址的源（协议 + 主机 + 端口，`@shared/chat` 的 `originOf`），取用是 `keys.get(哪一家, 现在的源)`，源对不上就当没有——地址换到别的服务器以后原来的密钥不会发过去，换回来又能用；旧格式的文件（一家一个字符串）当作给默认地址填的。要用密钥的地方都带上地址去取，别绕过这一层。
- **把地址换到别的服务器要用户确认**（12-22）：`ModelService.setConfig` 是异步的，源变了、又不是那一家的默认地址时调 `confirmAddress`（`index.ts` 里是 `dialog.showMessageBox`，系统对话框，页面里的脚本点不到），没确认就不改、抛错；一次只问一个，smoke 下一律当作没确认。同一个服务器上改路径、改模型名、改回默认地址不用问。
- 日志（name `llm`）每次调用一行：用途、模型、首字 / 总耗时、工具名、是否切换 / 离线、每家结果、字数和 token 数。**不传内容进去**，对方的错误说明也不记（只记 HTTP 状态和错误码）。
- 聊天记录（迁移 008：`chat_message`、`chat_summary`）只在本机；`ChatService`（`app/main/chat.ts`）一次只答一句（`ChatBusyError`），流式事件走 `CHAT_STREAM_CHANNEL`（preload 的 `onChatStream`）。
- 上下文（`@shared/chat` 的 `buildContext`）：人设卡 → 规则 → 日程快照（≤ 1200 字，`getDay` + `TodoService.today()`）→ 相关记忆（≤ 800，11 号 `setMemoryProvider`）→ 更早的摘要（≤ 600）→ 最近 20 轮，合计 ≤ 6000 字，超了先丢最早的轮。挤出最近 20 轮、没进摘要的攒够 4 轮做一次增量摘要，摘要请求只带这几轮（SPEC-0-3）。
- 人设卡在 `@shared/chat/persona.ts`（伊蕾娜，只用于非商业课程演示；11 号加了 Alice 老师）；规则 `CHAT_RULES` 是 10 号写的工具规则（见下一节）。
- 课表多模态：`index.ts` 里有通义千问密钥时 `importer.setVlm(makeVlm(llm))`，密钥改了跟着刷新；VL 走 `kind: 'vl'`、不流式、85 秒超时。「没认出来」时页面先弹同意框，再调 `import:aiRecognize(会话, true)`。
- smoke 换模型地址用 `LlmOverride`，只在 `GSD_SMOKE=1` 时生效。给 11 号的接口见 `聊天接入说明.md` 第 6 节。

### 工具调用（10 号分支定的）
- 6 个工具在 `@shared/chat/tools.ts`（`TOOL_SPECS`，OpenAI 格式），执行在主进程 `ChatTools`（`app/main/chat-tools.ts`）：`query_schedule` 直接执行；`add_task`、`update_progress`、没冲突的 `add_event` 执行后出**结果卡片**，可一键撤销；有冲突的 `add_event`、`report_course_change`、`reduce_daily` 只出**待确认卡片**（6 号的方案，`RescheduleService.propose`），用户在聊天里点「确认调整 / 暂不调整 / 放弃」才写。改库一律走 `TodoService` / `RescheduleService`，事件照发（聊天里说做完了 → `task_done`，`source: 'chat'`）。
- 主进程硬检查，不靠模型自觉：预计耗时必须能在用户最近 3 句话里找到（`@shared/chat/duration.ts` 的 `parseDurations` / `estimateMatches`），否则回 `need_estimate` 让模型追问（SPEC-SC-5）；作业要有截止、截止必须晚于现在；同名任务、课名对不上 / 不唯一回 `ask` 带候选。工具结果 `ToolResult` = `ok` / `proposal` / `ask` / `error` + `code` + 一句给模型看的话；`ChatTools.run` 不抛错。
- `ChatService.answer`：模型 ⇄ 工具每轮最多 `MAX_TOOL_ROUNDS = 4` 次（之后不再给工具），每次最多 3 个调用；DeepSeek 的 `reasoning_content` 在同一轮往返里带回去。回复说完后用 `detectFalsePromise`（`@shared/chat/promise.ts`）查「嘴上答应」：改日程的意图 + 完成的说法 + 这轮没有成功执行对应工具（`no_tool` / `tool_failed` / `not_confirmed`）→ 清掉这句（`restart`，`reason: 'regenerate'`）、加一条纠正重新生成一次，还不行换成 `PROMISE_FALLBACK`（SPEC-AI-2）。
- 卡片存表 `chat_card`（迁移 009，跟着 `chat_message` 删）：结果卡 `done → undone`，待确认卡 `pending → applied / kept / discarded / expired`；`ChatMessageView.cards` 带着，页面 `components/ChatCard.vue`，按钮走 `chat:card(cardId, 'confirm' | 'keep' | 'discard' | 'undo')`。卡片只在本机、不发给模型；工具记录存在那句回复的 `tool_calls` 列，以后的上下文里作为一条 system 消息跟在回复后面（`toolNote`）。
- 主进程改了数据，聊天流推 `{ kind: 'changed', scopes: ['todo' | 'timetable' | 'reminders'] }`，页面重读待办 / 课表 / 提醒条（`reminders` 是 11 号加的）（四种 AppEvent 不动）。日程快照的阶段、截止后面带〔task_id、block_id〕给模型填参数用。
- 日志只记工具名、结果种类、错误码、耗时（`chat-tools` 模块），不记参数里的任务名和聊天内容。
- 话术集在 `app/main/toolcheck/corpus.ts`（AI-1 30 句、SC-5 10 句、AI-2 5 句，编的），`runToolcheck` 每句一个全新内存库 + 固定时钟。本机假接口跑 `npm run evidence:chat-tools`；真模型在开发版 设置 → 模型密钥 → 工具调用话术测试（用户在场），写 `evidence/chat_tools/real_run.json`。改了工具、规则或人设卡后两边都要再跑。

### 记忆与主动消息（11 号分支定的）
- 表 `memory`（迁移 010）：一句话的内容、类型（经历 / 偏好 / 情绪 / 计划）、重要度 1–5、跟进时刻 `follow_at`（毫秒）、`followed_at` / `follow_state`（`done` 问过 / `skipped` 过了 3 天没见到用户）、向量（512 个 float32 的 BLOB，可以为空）、`mentions`、`updated_at`（新近度按它）。`chat_message` 加 `proactive`（人物先开口的种类）和 `ref_id`（提醒 id 或记忆 id）。库层只走 `app/main/db/memory.ts`。
- **整理**：`MemoryService.tick()`（和提醒同一个 30 秒定时器）：所有人物里最后一条聊天停了 10 分钟、`memory.cursor` 之后有用户说的话 → `llm.chat({ purpose: 'memory', stream: false, temperature: 0 })`，只带 cursor 之后的对话（多于 4000 字分批），工具已经录进日程的那句会标出来；不带已有记忆，合并在本地做。失败 cursor 不动，10 分钟后再试。纯逻辑在 `@shared/memory`：`parseExtraction`（坏条目丢掉、内容截 80 字、跟进时间早于现在 / 超过 180 天当没有、一次最多 10 条、只有日期按那天 20:00）、`mergePlan`（余弦 ≥ `MERGE_COSINE = 0.85` 或去标点后相同 → 合并：新说法、重要度取大、有新跟进时间就重新跟进；没向量时用二元组 ≥ 0.6）。0.85 是用真 bge 标定的（`evidence/memory/embed_calibration.json`），换模型要重新标定。
- **向量**：bge-small-zh-v1.5 在识别服务里（`embed.status`、`embed.texts`，第一次用才加载，CLS + 归一化，512 维），主进程 `OcrEmbedder`；向量存库，检索在主进程内存里算。模型 / 依赖 / 服务不在 → 照样存（向量空），合并检索退回二元组，好了以后后台补算。
- **检索**：用户每说一句 `MemoryService.retrieve(这句)`：`rankMemories` = 0.6 × 相似度 + 0.25 × 重要度/5 + 0.15 × 0.98^天数，取前 5，`memoryLines` 写成「MM-DD 说：…」≤ 800 字，放进 9 号留的【相关记忆】。两个人物共用记忆。出错当没有。
- **删除全部记忆**（设置 → 人物）：`MemoryService.clearAll()` 一个事务删记忆、两个人物的全部聊天记录（含摘要、卡片），cursor 归零；作废正在进行的整理（结果回来丢掉）、排着的主动消息；聊天流推 `reset`。课表、任务、作息、提醒记录保留。界面上没有记忆清单，只显示件数和向量模型状态。
- **主动消息**（`ProactiveService`，规则在 `@shared/proactive`）：人物用 `ChatService.speak(req)` 先开口——同样拼上下文（当前人物的卡、规则、快照、相关记忆、最近几轮），最后加一条 system「【现在由你先开口】…」，**不给工具**，流式进聊天面板，存 `chat_message`（标 `proactive`）；模型不可用用模板。用户正在聊就排队，这一句说完再说。
  - 问进度、截止风险、已过截止：7 号 `ReminderService` 照旧判断时机和去重，`ReminderWriter` 多了可选的 `after(fired)`（事务提交、事件发完后调）；`ProactiveService.writer` 交给 `setWriter`：文案先用模板，人物说完后 `rewriteBody` 回写提醒条，推 `changed: ['reminders']`。上课、阶段开始只是报时，仍是模板、不进聊天。同一个作业排着的旧风险被新的顶掉；排了 30 分钟还没说的提醒丢掉。睡觉时段 7 号只记不发，这里也不说。
  - 记忆跟进、每天问候（关心类）：`tick(present)` / `arrive()`；**用户「在」才说**（主窗口获得焦点，或 12 号的桌面从被挡住变成露出来 `DesktopService.onArrive`；「在」= 桌面露着且 5 分钟内动过键盘鼠标，或主窗口在前台），睡觉时段不说，**合起来每小时最多一条**；跟进每条只问一次，过了跟进时刻 3 天还没见到用户就 `skipped`；今天第一次见面时跟进里顺便打招呼，问候不再单独来。状态在 settings `proactive.state`。smoke 模式不自动 tick（由 smoke 自己调）。
- **人设**：`@shared/chat/persona.ts` 有 `ELAINA`、`TEACHER`（Alice，魔法教室的老师，用户 12-02 定的名字），`PersonaId = 'elaina' | 'teacher'`。`ChatService.setPersona(id)`（回复中不能切，抛 `ChatBusyError`）：当前人物存 settings `chat.persona`，聊天记录和摘要按人物分，**记忆共用**；主动消息由当前人物说；岛屿画面不跟着切。IPC `persona:get / set`、`memory:clearAll`、开发版 `memory:memcheck`。
- 日志只记种类、id、条数、分数、是否排队 / 跳过 / 用了模板，**不记聊天、记忆的文字和提醒的话**；证据只有计划编号、日期、计数和对错。
- 测试：`tests/memory-logic` / `memory-service` / `proactive` / `persona` / `memory-spec`，假接口 + 假向量器（`tests/helpers/memory-env.ts`）+ 假时钟。真模型：开发版 设置 → 人物 → 记忆测试（用户在场），写 `evidence/memory/real_run.json`。改了抽取提示、人设卡、主动消息的事由后两边都要再跑。

### 桌面窗口（12 号分支定的）
- 三种模式（`@shared/desktop` 的 `resolveMode`）：`wallpaper`（Windows，嵌进壁纸层）、`mac-desktop`（`type: 'desktop'`）、`window`（普通窗口，开发默认、兜底）。打包版默认贴桌面，托盘可切；设置在 settings `desktop.config`（`mode`、`paused`、`fakeBattery`，14 号加了 `corner`、`collapsed`）。只铺主显示器，视频按 cover 裁切，卡片锚在工作区的一个角（默认右上，见 14 号一节）。
- **Win32 只在 `app/main/desktop/win32.ts`**（koffi，`koffi.ts` 按需加载；加载失败自动用普通窗口，应用照常能用）。判断全是纯函数：`detectLayout`（看窗口树，不看版本号）、`verifyEmbed`、`embedStyles`。新版布局（24H2）**要求 `Progman` 里有 `WorkerW` 子窗口**，没有就发一次 `0x052C`（资源管理器刚重启时就是这样，12-09 实测）。改嵌入逻辑后跑 `tests/fixtures/desktop/*.tree.json`（真机窗口树）。
- **资源管理器重启**：嵌进去的窗口只收到 `WM_NCDESTROY`、缺 `WM_DESTROY`，Electron 会崩（`0xc000041d`）；15 号起 `win32.ts` 的 `guardWallpaperDestroy` 补发一次，进程不再崩、约 4 秒重新嵌入（12-21 Windows 实测，ADR-008「实机验证结果」最后一小节）。看门狗照旧留着兜底：贴在壁纸层时有看门狗（`relaunch.ts` / `watchdog.ts`，另一个 `ELECTRON_RUN_AS_NODE` 进程），非正常退出 3 秒后按原参数重启，10 分钟最多 3 次。所以**别的服务都要能从库里的状态冷启动恢复**（提醒不补发、主动消息排队丢了就丢了），不要依赖进程一直活着。正常退出要走 `app.quit()`（会给看门狗发 `bye`）；`app.exit()` 会被当成崩溃。
- 桌面页 `#/desktop`（`pages/DesktopPage.vue`，`meta.bare`）：没有键盘焦点，**要打字的界面都放主窗口**；它也拿不到焦点事件，所以数据改了要主进程主动通知（`TodoService` 的 `onChange` 每次重排写库后推 `changed: ['todo']`；别的数据要在桌面上显示时照这个做）；卡片是 `TodayCourses` + `TodoCard`（睡觉时换成晚安卡，14 号），「添加」打开主窗口。页面只上报帧率等数字（`desktop:stats`），播放 / 暂停由主进程推（`DESKTOP_CHANNEL` 的 `state`）。视频走 `gsd-media://<场景>/<文件名>`（13 号改的：只给那个场景目录里的文件，支持 Range）。画面是 13 号的播放器（见下一节）。
- 鼠标：坐标按窗口的**客户区**、用 Electron 报的**显示器缩放**换算（`screenToPage` + `pageScale`）——嵌进 Explorer 后 `GetDpiForWindow` 一直报 96，带边框时客户区比窗口小一圈（12-13 实测）；桌面窗口要 `thickFrame: false`。主进程 30 Hz 看光标正下方是不是桌面（Windows `WindowFromPoint` 类名，Mac CGWindowList），是才转发；左键 Windows 用 Raw Input 旁听。默认 `sendInputEvent`（实机生效），`GSD_FORWARD=synthetic` 换成页面合成事件（`desktop-input.ts`，悬停用 `.gsd-hover` 类，样式里和 `:hover` 一起写）。只转发移动和左键。
- 暂停与省电（`monitor.ts`，每秒）：优先级 睡眠 > 锁屏 > 用户暂停 > 被挡住（≥ 95% 工作区）> 全屏程序 > 电池（静态画面）。Chromium 自己的遮挡判断关掉了（`CalculateNativeWinOcclusion`、`backgroundThrottling: false`）。托盘「导出性能记录」出每秒时间线和当时的窗口树（SPEC-DS-10 的证据）。
- 托盘：打开共生岛 / 今日待办 / 设置、贴在桌面上、暂停动画、卡片位置（14 号）、调试（模拟电池、显示帧率、导出性能记录）、退出；`Ctrl+Alt+G` 打开主窗口。有托盘时关掉主窗口不退出。
- Windows 上测（12–14 号的办法；15 号起主要用源码包 + `scripts/win/`，见 15 号一节）：`node scripts/pack-win.mjs` 打免安装包（用户用微信传过去），`1-desktop-probe.bat` 跑 ADR-008 清单的验证工具（结果在 Windows 桌面「共生岛桌面验证」），`2-start-app.bat` 正常启动。验证工具的截图会拍到用户桌面上的文件名，**不放进公开仓库**，证据只放 `probe.json` 这类数据（路径换成占位符）。
- 日志只记模式、布局、问题代号、帧率和状态，不记窗口标题；窗口树只有类名、句柄、位置、样式。

### 播放器（13 号分支定的）
- 素材规格见 `docs/04_Harness/播放器接入说明.md`、`木屋室内接入说明.md`。三个场景的清单统一由 `@shared/player` 的 `parseManifest` 读成 `SceneManifest`：每个片段都有 `views`（岛屿、教室补成单机位 `main`），`fadeMode` 区分 `baked`（淡入淡出已做进视频）/ `player`（播放器做，现在只有木屋 D2）。缺文件的片段 / 机位去掉，缺背景的清单整份不用（`app/main/player/media.ts` 的 `MediaLibrary`，状态在 设置 → 资源目录）。**视频不进 Git、不进安装包**。
- **状态机在主进程、纯函数**：`@shared/player` 的 `island.ts` / `classroom.ts` / `cabin.ts`，输入状态 + 清单 + 现在 + 随机数（都由调用方给），输出 `Decision`（下一段播什么、淡入淡出、交叉淡化、背景换不换、`phaseLock`）。`PlayerService`（`app/main/player/service.ts`）把 Decision 编号成 `Segment` 推给桌面页（`DESKTOP_CHANNEL` 的 `{ kind: 'player', cmd }`：`reset` / `next{afterSeq}` / `rate` / `none`，14 号加了 `notice`）。**状态机只按页面实际开始播的那段推进**：页面每开始一段报 `player:started`（带上一段呈现了几帧、等了多久、衔接间隔），没报就不往下走；`next` 只在 `afterSeq` 还是页面正在播的那段时有效，事件来了主进程直接重推一个新的 `next` 顶掉。
- 岛屿规则（SPEC-DS-9）：优先级 事件 > 日程（14 号：要换场景）> 时段 > 空闲插入；只在片段播完 / 循环边界换。reminder → B2 挥手、task_done → B3 欢呼、deadline_risk → B4 小跑回屋（场景串联关着时之后空一圈背景，在 stand 淡入 A1；开着时直接进木屋，见下一节）；同种事件只留一条、风险优先、90 秒过期。在花箱、篝火时来事件走回 stand 再做（坐着的完成 / 提醒做完再回去坐下，用户 12-13 定的默认）。时段：早 = 作息「几点开始安排」到 11:00，午 11:00–17:00，夜 17:00 到第二天开始安排（`islandTimeAt`）；换时段只在 A1 / C3 循环边界交叉淡化 24 帧。空闲时在 stand 每 3–5 圈插一个动作（同一个不连着）；夜里默认去篝火坐。
- 教室：伊蕾娜 B5 循环，老师 T1 每 2–3 圈插一次 T2。木屋按 `flow` 走，B1 学习时 task_done → B6（最多排 5 次，一圈 B1 播一次，14 号改的），机位只在 B1 圈边界换，D2 睡觉由播放器淡入 / 淡出、和 `bg_cabin_late` 同相位。场景之间怎么串见下一节（14 号）。
- 页面播放器 `app/renderer/src/player/ClipPlayer.ts`：每条轨道（背景、伊蕾娜、老师）三个 `<video>` 轮换，**不用 `loop` 属性**，按 `requestVideoFrameCallback` 的帧号判断播到最后一帧再换到预载好的那个；没准备好就停在最后一帧等（记 `stallMs`）。人物层按 12 号的 `coverFit` 贴到清单的 x / y / w / h。淡入淡出、交叉淡化都按帧号算。暂停 / 电池静态都是停在当前帧。
- **窗口随时可能被重建**：页面每秒随 `desktop:stats.player` 报进度，新窗口 `player:hello` 时主进程按「最后一次进度 + 过去的时间」估帧接着播（离结尾不到 12 帧就从下一段开始）。主进程重启（看门狗）就是冷启动。
- 首页（`HomePage.vue`）只是简化版：`player:home` 给当前时段的背景 + A1 两个视频循环播，主窗口藏起来时暂停，不跑状态机。两个视频由 `src/player/SyncLoop.ts` 管：开头、每圈接缝、窗口回来时先跳到同一处，都能播了再一起播。别改成各自 `loop`（会越差越多），也别在 `canplay` / `canplaythrough` 里跳转（跳完又会触发，原来就这样一直停在第 0 秒，12-22 修）；smoke 的 home 一项查它。
- 自动验收也能不开主窗口跑：`npm run evidence:player -- --real`（Mac）、测试包的 `4-player-acceptance.bat`（Windows）；这时**不管电池**（笔记本拔了电源会变静态，测不了播放），被挡住照样暂停；`GSD_PLAYER_ACCEPTANCE_RATE=2` 倍速跑只用来查问题。smoke 的桌面窗口也不管电池。
- 调试：设置 →「桌面播放器」（只在开发版或 `GSD_DESKTOP_DEBUG=1` 时出现）可以触发事件、强制时段、切场景、播任意片段、倍速，「自动验收」按 SPEC-DS-9 / DS-2 / DS-3 走一遍写 JSON（`app/main/player/acceptance.ts`）；「导出播放记录」写最近的片段历史和背景每圈统计。
- 页面里视频的 z-index 只在播放器的容器（`.layers`，`isolation: isolate`）里比；桌面上要盖在视频上面的东西（待办卡、帧率、头顶气泡）放容器外面。smoke 的 player 一项会查卡片是不是在视频上面。
- 日志只记场景、片段名、种类、等待超过 200 ms 的情况，不记任务名和提醒的话。

### 一天的流程与桌面卡片（14 号分支定的）
- **日程状态**是纯函数 `@shared/dayflow` 的 `dayStateAt(input)`：输入「现在」（日期 + 分钟）、作息的「几点开始 / 不再安排」、当天的课（`getDay`，已叠加调课）、当天的排程块，时钟由调用方给。优先级 上课 > 睡觉 > 学习 > 起床 > 空闲：上课 = 在课的时间里（相邻两节间隔 ≤ 20 分钟连起来，课间不来回跑）；睡觉 = 作息的睡觉时段（和 7 号一样）；学习 = 作业 / 每日必做的块没勾、在块的时间里（间隔 ≤ 15 分钟连起来；勾掉了马上不算）；起床 = 「几点开始安排」后 20 分钟；其余空闲。可调整活动不算学习（在岛上做）。
- 主进程 `DayFlowService`（`app/main/dayflow.ts`）：待办改了（`TodoService.onChange`）马上重算，另外跟提醒同一个 30 秒定时器；**变了才发** `schedule_state`（`since` / `until` 是毫秒时间戳），日志只记状态代号。`force(状态 | null)` 给调试面板。IPC `dayflow:get`。
- **场景串联**在播放器里（`@shared/player` 的 `flow.ts` + `PlayerService`）：日程 → 该在哪个场景（上课 → 教室；学习、截止风险后 30 分钟 → 木屋；睡觉 → 木屋；起床 → 木屋起床流程走完再回岛；空闲 → 岛屿；场景缺视频就留在岛上）。换场景 = 先回到能离开的循环、播这一圈时 12 帧淡出 → 空场 → 页面报空场开始了，主进程 `reset` 新场景 12 帧淡入。只在片段播完 / 循环边界换，13 号的规则都不变。用户 12-14 定：**白天学习也进木屋**（夜里那套光照）；**白天截止风险**先挥手再进木屋。手动「切场景」会关掉场景串联，调试面板点「日程」任意一项再打开。
- 来了事件但人物没法反应（在教室、在木屋藏着、换场景中）：`PlayerCommand` 的 `notice`，桌面卡片下面提示 5 秒。
- **桌面卡片**：今日课程（`TodayCourses`）+ 今日待办（`TodoCard`），锚在工作区的一个角（settings `desktop.config` 的 `corner`：`tr` / `br` / `tl` / `bl`，托盘「卡片位置」、设置 → 外观），可以收起成小标签（`collapsed`）；不做自动避开图标（用户 12-14 定）。日程是「睡觉」时换成晚安卡（`GoodnightCard`：明天第一节课、今天还剩几段），人物先开口的话不弹气泡。
- 课表、学期、节次、导入、调课引起的重排（`timetableTouched(reason)`），主进程推 `changed: ['todo', 'timetable']`：桌面页没有焦点，今日课程卡、晚安卡靠它重读课表（Windows 12-14 复测发现晚安卡用了旧课表）。
- **浮层窗口**（`app/main/desktop/popup.ts`，页面 `#/popup`）：壁纸层在桌面图标下面、没有键盘，所以贴桌面时「整个写完了吗」、重排确认卡、点人物的输入条都弹在一个无边框、透明、置顶、不进任务栏的小窗口里，摆在卡片旁边 / 人物头顶（`popupBounds`，夹进工作区）；同一时间只有一个，答完、Esc、点别处就关；点人物的输入条里同时显示这个人物的回复，开着时头顶不弹（Windows 复测：输入条会盖住头顶气泡）。重排确认的结果由主进程转告桌面页（`DesktopEvent` 的 `popup`，`settleFromElsewhere`）。普通窗口模式还在页面里弹（`DesktopLayout.popups`）。
- **点人物**：`gsd-media` 协议加了跨域头、`<video crossOrigin>`，页面能读人物层的像素：`ClipPlayer.hitTest` 看点击位置周围 7×7 像素透不透明（老师在上面先看），`figure` 每 0.5 秒按不透明像素找头顶（气泡、「和伊蕾娜聊天」的提示用）；读不了像素就按人物层的框估。头顶气泡见 `聊天接入说明.md` 第 6.5 节。
- 「回到桌面」（11 号的问候）12 号已经接了 `DesktopService.onArrive`，没改。
- 日志只记状态代号、场景、浮层种类和结果，不记任务名、课程名、聊天内容。

### 安装包、首次启动与验收（15 号分支定的）
- **安装包只在 Windows 上打**（Mac 上要 Wine，用户 12-16 定）：`node scripts/pack-src.mjs` 打源码包 → 用户传到 Windows 解压 → `0-setup.bat`（装 Node 依赖、Python 打包环境）→ `1-verify.bat`（typecheck、npm test、Python 测试、smoke、各 evidence）→ `2-build.bat`（PyInstaller 打识别服务 `services/ocr/gsd-ocr.spec` → electron-builder）→ `3-collect.bat` 收结果；`5-netcapture.bat` 抓包，`6-debug-start.bat` 带调试启动已装好的版本。脚本在 `scripts/win/`，说明 `README-windows.txt`、`README-round3.txt`。
- `electron-builder.yml`：NSIS、x64、**不签名**（SmartScreen 会提示未知发布者）、按用户安装、可选目录，卸载不删数据；`appId` `cn.gongshengdao.app` 同时是系统通知的 AppUserModelID（`@shared/release` 的 `APP_ID`，`index.ts` 里 `setAppUserModelId`）。识别服务（PyInstaller 文件夹）和 bge 模型走 `extraResources`（`resources/ocr`、`resources/models`）；koffi 的 `.node` 在 `asarUnpack`。**视频、人物模型不进安装包**，首次启动选视频目录。
- **首次启动向导**（`#/welcome`，`pages/WelcomePage.vue`，Q 版小魔女 `components/ChibiGuide.vue` 是原创 SVG，颜色用 `--chibi-*` 变量）：`WIZARD_STEPS` = 欢迎 → 视频目录 → 学期 → 作息 → 模型密钥 → 导入课表 → 完成；每一步都能跳过、以后在设置里改。状态在 settings `onboarding`（`doneAt`、`skipped`），`ReleaseService`（`app/main/release.ts`）判断要不要弹；IPC `onboarding:get / finish`。
- **导出验收记录**（设置 → 诊断，`release:exportRecord`）：一份 JSON，只有版本、平台、各项计数和状态、模型调用统计（次数、耗时、切换）、事件计数；路径换成占位，不带课程名、任务名、聊天内容和密钥。
- 关掉了 Chromium 的拼写检查（`setSpellCheckerEnabled(false)`、各窗口 `spellcheck: false`）：否则会去 Google 下载英文字典，抓包时多出一个域名（12-16 Windows 抓包发现，12-18 的 1005 版关掉）；smoke 查它是关的。12-18 用新数据目录抓包时，第一次启动仍然抓到一次字典下载（0 字节上传、不带用户数据）：用户 12-18 定单列、不算不通过，没有再重测（ADR-011）。
- 抓包（SPEC-0-3）：Windows 上 Chromium NetLog + 每秒采样进程 TCP 连接，`scripts/netlog-analyze.mjs` 按空闲 / 导入 / 聊天分阶段统计；只允许连两家模型的域名（Chromium 的字典下载单列在 `verdict.chromiumDict`），识别服务进程 0 连接。
- Windows 测试那边把结果传到 GitHub 的**草稿发布**（带人物画面、安装包，必须一直是草稿）；仓库里只登记 JSON、日志和文字说明（`evidence/release/`），路径换占位，录像和截图不进仓库。逐条的验收状态在 `evidence/release/验收总表.md`。带人物的东西哪些随仓库公开、哪些不公开，见 `docs/04_Harness/AI操作约定.md` 第 5 节。

### 识别服务
- 协议是标准输入输出上的 JSON Lines，见 `services/ocr/rpc.py` 开头。加方法：在 Python 里 `@method("名字")`，主进程用 `ocr.request('名字', 参数)`。
- 标准输出只走协议，Python 里的 `print` 和第三方库的输出都会进日志，不会搞乱协议。
- 识别服务起不来不能影响课表和待办（SPEC-0-4）。
- 退出走 `app/main/quit.ts`（12-22）：停识别服务 → 关数据库 → 用 `setImmediate` 隔一轮事件循环再 `app.quit()`。在 `before-quit` 里收尾完直接调 `app.quit()`（写在 `then` 里也一样）可能跟着那一次一起被拦下：没有识别服务进程要等时，应用会卡在「窗口没了、数据库关了、进程还在」。退出时要多做一步，加在 `index.ts` 传给 `quitHandler` 的 `begin` 里。

### 测试
- 逻辑写在**不引用 `electron`** 的模块里（像 `db/`、`log/`、`events.ts`、`ocr-bridge.ts` 那样，路径和依赖从参数传进来），这样 Vitest 能直接测。只有 `index.ts`、`ipc.ts`、`smoke.ts` 这类接线的文件，和 `desktop/` 里管窗口、托盘的那几个（`host` / `index` / `forwarder` / `monitor` / `popup` / `probe` / `tray`）引用 `electron`。
- 要测时间相关的逻辑，把「现在几点」做成参数（见 `createLogger` 的 `now`），不要在逻辑里直接 `new Date()`。排程、解析必须是确定性的（SPEC-0-2）。
- 有验收标准的流程要留下机器可读的结果（JSON）或检查图，放 `evidence/`（观测性约定）。

### 界面
- **美术按用户给的设计稿来，不要改**：米白纸 + 草绿（浅色）、墨绿（深色）两套，只能在浅色 / 深色 / 跟随系统之间切换，不做换色、不做玻璃效果。尺寸是设计稿 1586×992 缩到 1280×800 取的。
- 颜色只用 `app/renderer/src/styles.css` 里的变量（`light-dark(浅, 深)`），组件里不直接写颜色值（现有的例外：阴影、遮罩、盖在视频上的字，和 Q 版小魔女 / 标志这类 SVG 插画）。
- 现成的样式：`.page` / `.page-head` / `.page-title`（小枝 + 标题 + 副标题）、`.section-head`、`.card`、`.btn`（描边）和 `.btn.leaf`（草绿底）、`.rise`（进场上浮）。图标用 `<AppIcon name="…">`，加图标在 `components/AppIcon.vue` 的表里加一项。
- 大栏目都已经有自己的页了（今日待办 `pages/TodoPage.vue`，`/todo` 和 `/todo/tasks` 两个标签）；设置里的分页也都做完了；新加分页在 `src/pages.ts` 加一项。
- 首页今日安排里的课和任务都是真的（2、5 号分支）；右边聊天是真的（9 号，`components/ChatPanel.vue` + `src/chat.ts`；11 号在顶上加了伊蕾娜 / Alice 老师的切换）；岛屿画面是当前时段的视频（13 号，没有视频时是夜景静帧）。
- 今日课程卡是 `components/TodayCourses.vue`（课程表页和 14 号的桌面卡片都用它）。
- 头像图片放 `app/renderer/public/local/avatar.png`（不进仓库，人物形象有版权）；没有这个文件时显示魔女帽剪影。**新开 worktree 时它不会跟过来**（不进 Git），要从仓库主目录的同一位置拷一份，否则聊天头像变成帽子。Alice 老师的头像是同一个文件夹的 `teacher.png`。
- 动画都要在系统开了「减弱动态效果」时停掉（`styles.css` 末尾统一处理了，新加的动画用 `animation` / `transition` 写就会被覆盖到）。

## 6. 现在的状态
> 2026-12-02 把原来的 8–26 号合并成 8 个分支（共 15 个），代码注释里的旧编号按 `功能分支.md` 第 7 节换算。

| 分支 | 状态 |
|---|---|
| 1 `feat/app-scaffold` | Mac 上完成：65 个测试通过，`npm run smoke` 5 项全过（`evidence/app_scaffold/`）；主窗口界面按设计稿做好（今日安排、聊天当时是示例数据，2、5、9 号已接真数据）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 2 `feat/timetable-core` | Mac 上完成：迁移 002（term、period_config、course、course_slot）；周次 45/45、教学周 30/30、节次 3 组全对（`evidence/timetable_core/`）；课程表周视图、手动录入、今日课程卡、学期与节次设置页；210 个测试通过，`npm run smoke` 6 项全过。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 3 `feat/course-override` | Mac 上完成：迁移 003（course_override）；四种调课按天叠加、可单独撤销；设置 → 调课页，周视图和今日课程卡标出调课；SPEC-TM-3 9/9（`evidence/course_override/`）；255 个测试通过，`npm run smoke` 7 项全过。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 4 `feat/scheduler` | Mac 上完成：迁移 004（task、routine、schedule_block、daily_reduction）；空闲时段、三轮排程（截止优先）、截止风险都是纯函数（`app/shared/schedule/`），`replan` 写库；SPEC-SC-1 对拍一致，200 组随机 0 重叠 / 0 差异 / 分段 0 违反 / 排不完 79/79 有风险提示（`evidence/scheduler/`）；506 个测试通过，`npm run smoke` 8 项全过。不带界面（5 号接）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 5 `feat/todo` | Mac 上完成：今日待办页（待办卡、全部任务）、录入表单、「整个写完了吗」、设置 → 作息、首页今日安排接真数据；`TodoService` 改库 + 重排、勾选扣时、每段发 `task_done`、等待反馈 / 没做 / 撤销、同意减量、跨天重排；迁移 005（块 id 只增不复用），replan 保留没挪动的块的 id；583 个测试通过（待办 77 个，含 SPEC-0-4 断网），`npm run smoke` 9 项全过（`evidence/todo/`）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`）；12-21 拔网线的断网演示通过（`evidence/release/windows_20261221_offline/`） |
| 6 `feat/reschedule-confirm` | Mac 上完成：迁移 006（event 表、schedule_block.pinned）；`RescheduleService` 出方案不写库（`db.peek`）、确认才写、暂不调整钉住、放弃、方案过时 / 过期；临时活动、调课增删、每日必做减量、标红的段重新安排都走三行确认卡片；待办卡显示临时活动、冲突段标红；SPEC-SC-6 三个场景（含开题 4.6 班会固定用例）+ 调课 2 个 + 减量 3 个用例；619 个测试通过，`npm run smoke` 10 项全过（`evidence/reschedule_confirm/`）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 7 `feat/reminders` | Mac 上完成：迁移 007（reminder、risk_alert）；`ReminderService` 每 30 秒 / 启动 / 唤醒按现在的状态算到点的提醒（纯函数 `dueReminders`）：上课前、阶段开始前、超时问进度（每段一次）、截止风险动态间隔与最短间隔、知道了不解除、暂停到今晚 / 明早、睡觉时段只记不弹、重启 / 唤醒不补发；截止风险同时发系统通知；事件 `reminder` / `deadline_risk` 补了 `reminderId` 等字段；提醒条、左边栏个数、设置 → 提醒；669 个测试通过，`npm run smoke` 11 项全过（`evidence/reminders/`）；系统通知的手动截图没拿到：开发版（没签名的 Electron）没有出现在 macOS 的通知列表里，主进程日志里是 `notified: true`；15 号已设 AppUserModelID，12-16 Windows 安装版发的系统通知在系统通知记录里查到（`evidence/release/windows_20261216_install/notification-os.json`）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 8 `feat/timetable-import` | Mac 上完成：识别服务（OpenCV 切格、透视校正、RapidOCR，依赖在 `.venv`）、字段解析、坐标聚类、核对页（三类标黄 + AI 核验不一致）、替换 / 追加保存、设置 → 课表导入（AI 核验开关与同意）；合成课表 24 张字段级准确率 96.9%（有线 + 拍照 97.4%）、用户的真实课表 1 张全对，两次识别一致；SPEC-TT-1/2/4（聚类）/5/6 ✅（用户 12-02 定）；`npm test` 全过（真识别一组要 `.venv`），`npm run smoke` 12 项全过（`evidence/timetable_import/`）。AI 核验的真实调用在 9 号；Windows：15 号用 PyInstaller 打包，12-16 自检 3 张测试课表的格数、行数和 Mac 完全一样（`evidence/release/windows_20261216_install/ocr-selftest.json`） |
| 9 `feat/chat` | Mac 上完成自动化部分：模型调用层（流式、主备切换、离线回复、safeStorage 密钥、只记耗时不记内容）、设置 → 模型密钥（测试连接、首字耗时测试）、右边聊天面板接真数据（流式、停止、往上翻加载更早的）、迁移 008、上下文拼装与增量摘要、伊蕾娜人设卡、课表 AI 核验 / 「用 AI 识别」接上通义千问 VL；课表导入顺带两处（用户 12-02 要的）：核对页加「全部确认无误」，金智教务（ehall）「周次,星期N,节次,教室」写法的解析修好（用户的另一张真实课表（金智教务）16 门全对，合成集 96.94% 不变）；SPEC-0-3、SPEC-AI-5 ✅（本机假接口），12-02 用户填真密钥：两家测试连接都通、50 次首字中位数 1110 ms（SPEC-AI-4 ✅）、真实课表 AI 核验（TT-7 ✅）（`evidence/chat/`）；`npm test` 全过，`npm run smoke` 13 项全过。故意填错密钥的切换演示、「用 AI 识别」的真实调用 12-18 在 Windows 安装版上补做（`evidence/release/windows_20261218_online/`）；Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`）（safeStorage 在安装版上用真密钥用过） |
| 10 `feat/chat-tools` | Mac 上完成：6 个工具（查询直接执行、新增出结果卡片可撤销、改动出待确认卡片走 6 号流程）、耗时 / 截止的主进程硬检查、「嘴上答应」检测后重新生成、迁移 009（chat_card）、聊天里改了数据页面跟着刷新、工具规则；本机假接口 SPEC-SC-5 10/10 追问 0 条写库、SPEC-AI-2 5/5 纠正，`npm run evidence:chat-tools` 95 个测试通过，`npm test` 全过，`npm run smoke` 14 项全过；12-02 真模型（deepseek-flash）话术集 45 句全过：AI-1 30/30、闲聊误触发 0，SC-5 10/10，AI-2 5/5（`evidence/chat_tools/`）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`） |
| 11 `feat/memory` | Mac 上完成：迁移 010（memory、chat_message 加 proactive / ref_id）；停 10 分钟整理记忆（抽取、本地合并去重）、bge-small-zh 在识别服务里本地向量化（没有就退回二元组、好了补算）、0.6 / 0.25 / 0.15 检索前 5 进上下文、删除全部记忆（连聊天记录，课表任务保留）；主动消息：问进度 / 截止风险由人物在聊天里说并回写提醒条、记忆到期跟进只问一次、每天第一次问候（先用主窗口获得焦点代替回到桌面）、关心类每小时最多一条、断网模板；Alice 老师人设与切换、设置 → 人物；SPEC-AI-3 本机假接口 + 真 bge：3 件计划按时各跟进 1 次、删除后 0 次跟进 / 0 次提及（对照组不删时 20 次命中），阈值标定同一件事 11/12 合并、不同的事 0/18 误并、检索前 5 命中 12/12；`npm run evidence:memory` 38 个测试通过，`npm test` 全过，`npm run smoke` 15 项全过；12-02 真模型（deepseek-flash + 真 bge）记忆测试 SPEC-AI-3 全过（`evidence/memory/`）。Windows：12-16 在 15 号里补跑通过（类型检查、`npm test`、smoke 19/19，`evidence/release/windows_20261216_install/`）；15 号 bge 模型已随安装包带上（electron-builder 的 `extraResources`）（`ocr-selftest.json` 里向量模型可用） |
| 12 `feat/desktop-window` | 完成（**Windows 11 24H2 build 26100.9711 实机**，12-04、12-09 两轮，ADR-008 已接受）：嵌进壁纸层（24H2 分层子窗口，图标在画面上面）、Win+D / 虚拟桌面 / 锁屏后都在、资源管理器重启时进程被带崩 → 看门狗约 9–11 秒拉起并补发 `0x052C` 重新嵌入（15 号 12-21 已修：进程不崩、约 4 秒恢复）、koffi 在 asar 里可用；视频约 24 fps、被挡住暂停、模拟电池静态；`sendInputEvent` 在壁纸窗口里悬停 / 点击生效、挡住时 0 漏转发；托盘、Ctrl+Alt+G、普通窗口兜底；Mac 用 `type: 'desktop'`（本机能显示）；11 号的「回到桌面」换成真的；`npm test` 全过，`npm run smoke` 16 项全过（`evidence/desktop_window/`）。12-09 最终验收：真实鼠标在桌面待办卡上勾掉一项、全屏 / 最大化暂停、性能计数器采样（SPEC-DS-10 ✅）；验收发现主窗口新建的任务桌面卡要等 30–60 秒，已改成 `TodoService.onChange` 通知所有窗口重读（12-13 复测 101–140 ms 出现）。12-13 补测显示缩放：发现画面左右各露 7 px 壁纸、125% 时鼠标坐标没换算，已修（`thickFrame: false`、按客户区 + 显示器缩放换算），同日复测通过。12-13 Mac 贴桌面模式实测：成品视频播放循环正常（解码 24 fps）、电池时静态，亲手在桌面待办卡上悬停、勾选、答「写完了」都生效。Win10 / 23H2 的经典布局不在范围内（ADR-011） |
| 13 `feat/player` | 完成（Mac + **Windows 11 24H2 实机**，12-13）：三个场景的清单读取与视频目录设置（设置 → 资源目录）、页面分层播放器（每条轨道三个 `<video>`、按帧换段、cover 贴人物层、教室两层、木屋机位、播放器淡入淡出、窗口重建接着播）、岛屿 / 教室 / 木屋三个纯函数状态机、首页按时段播视频、调试面板与自动验收；状态机 1 万步长跑 0 错误；Mac 真视频原速自动验收 15/15（背景中位 24 fps、292 秒丢 12 帧、60 次换段 0 次等待）；`npm test` 全过，`npm run smoke` 17 项全过（`evidence/player/`）。12-13 **Windows 11 24H2 壁纸层原速复测**：自动验收 15/15、60 次换段 0 次等待、背景 / 人物中位 24 fps、CPU 中位 3.8%、用上了 GPU 视频解码（`evidence/player/windows_20261213/`）；同轮发现**桌面待办卡被视频盖住**（看不见但点得到），已修（视频层 `isolation: isolate`，smoke 加检查），更新包 5 复查通过（三档缩放都看得见、能勾选，换时段不闪，`windows_20261213_update5/`）；125% 时桌面图标会挡住「整个写完了吗」确认框的一部分（壁纸层在图标下面；14 号已把确认框放进图标上面的浮层窗口） |
| 14 `feat/day-flow` | 完成（Mac + **Windows 11 实机**，12-14 / 12-15）：日程状态纯函数 + `DayFlowService` 发 `schedule_state`；岛屿 ↔ 教室 ↔ 木屋按日程淡出 / 空场 / 淡入串起来（白天学习也进木屋、白天截止风险挥手后进木屋、夜里 B4 直接进木屋、起床流程走完再回岛）；桌面今日课程 + 待办卡四个角可选、可收起，睡觉时晚安卡；「整个写完了吗」、重排确认卡、点人物的输入条放在桌面图标上面的浮层窗口；点人物（像素透明度）聊天、头顶气泡流式显示；人物没法反应的事件卡片下提示；顺带修了 13 号 D2 每圈闪、B6 连着播。场景串联 1 万步长跑 0 错误，Mac 真视频原速自动验收 23/23（98 次换段 0 次等待）；`npm test` 全过，`npm run smoke` 18 项全过（`evidence/day_flow/`）。12-14 **Windows 11 壁纸层复测**（更新包 7）：自动验收 23/23（98 次换段 0 次等待、中位 24 fps、GPU 解码），100% / 125% 真实鼠标勾选、浮层在图标上面能打字、四个角、点伊蕾娜 / Alice 聊天、晚安模式都通过；发现的三个问题已修（「还有剩余」`step=5` 填不了 20、晚安卡用旧课表、输入条盖住回复——回复改在输入条里显示；课表类重排顺带推 `changed: ['timetable']`）；12-15 更新包 8 复查这三项都通过（`evidence/day_flow/windows_20261214/`、`windows_20261215/`），同轮又发现三个小问题已修：系统开了「减弱动态效果」时说完的头顶气泡马上透明、桌面窄卡片上课名 / 任务名被挤成一个字、减弱动态效果时每次换场景多算 12 帧丢帧（旧背景被新背景整个盖住还在播，屏幕上并没少帧），已修；12-15 更新包 9 复查这三项都通过，自动验收 23/23、丢帧 105 → 2（`windows_20261215_update9/`）。Windows 锁屏恢复、资源管理器重启、全屏暂停在 14 号的包上没再跑，12-18 / 12-21 在 15 号打出的包上补测通过（`evidence/release/windows_20261221_onsite/`、`windows_20261221_explorer_fix/`） |
| 15 `feat/release` | 完成（Mac + **Windows 11 实机**，12-16 ～ 12-21）：Windows 安装包（electron-builder NSIS 未签名，PyInstaller 打的识别服务带 RapidOCR 模型，bge 模型另放在安装包的 resources 里，不带视频）、首次启动向导（Q 版小魔女陪着走 7 步）、设置 → 诊断的导出验收记录、AppUserModelID 系统通知、Windows 测试 / 打包 / 抓包脚本。Windows 实机：打包 → 安装 → 启动检查 19/19 → 卸载干净，打包的识别服务和 Mac 结果一致；联网验收（真密钥首字 615 ms、主模型密钥失效 834 ms 切到通义千问、AI 核验关着时导入 0 请求、「用 AI 识别」1 次请求字段全对）；抓包里应用只连两家模型、识别服务 0 连接（另有一次 Chromium 首次启动下载拼写字典，0 上传，单列不算不通过；拼写检查已关）；拔网线断网课表待办照常；真实鼠标的完整演示「导入课表 → 桌面卡勾选 → 人物欢呼」一次走通；锁屏、全屏暂停；**资源管理器重启的崩溃修好**（壁纸窗口缺 `WM_DESTROY` 时补发，进程不崩、约 4 秒恢复）。验收规约 38 条全部 ✅（DL-3 项目报告 12-22 写完，`docs/06_报告/共生岛项目报告.docx`；用户 12-21 定删掉 DS-7、DS-1 只测 Windows 11；12-22 把没测过的范围从需求和规约里拿掉，ADR-011），见 `evidence/release/验收总表.md`；`npm test` 1117 通过，`npm run smoke` 19 项全过。12-22 报告定稿后又改了五处：页面只能直接读自己的页面文件（`own-page.ts`）、首页视频不再停在第 0 秒（`SyncLoop.ts`）、没有识别服务进程时退一次就退得掉（`quit.ts`，这两处见 `evidence/home_video_quit/`）、页面不能开新窗口也不把链接交给系统浏览器（`index.ts`）、模型密钥跟着接口地址走而且换服务器要在系统对话框里确认（`llm/keys.ts`、`llm/models.ts`，`tests/model-address.test.ts`）；模拟攻击 22 项拦下 20 项，WebRTC 和 DNS 预解析两项拦不下、还没处理（`evidence/security/`）；改完 `npm test` 1187 通过，`npm run smoke` 20 项全过。**这五处只在 Mac 上验证过，12-21 打的 Windows 安装包没有带上** |
