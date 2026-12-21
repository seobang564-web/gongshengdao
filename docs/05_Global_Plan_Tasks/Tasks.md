# Tasks · 任务分解

> 拆分规则见 `任务分解规范.md`。
> 功能开发按分支进行：分支划分、依赖和顺序见 `功能分支.md`（2026-12-02 起共 15 个分支，旧编号对照见该文第 7 节）。P1–P5 各表的「分支」一栏写的是分支编号和名字（省略前缀 `feat/`、`test/`）。

## 1. 美术管线（A）
| 编号 | 任务 | 产出物 | 验证 | 状态 |
|---|---|---|---|---|
| T-A-01 | 岛屿场景 v3（地形、草花、海与溪流、雾、三套光照） | `gongshengdao_scene_v3.py` | 三时段预览图 | ✅ |
| T-A-02 | 场景 v4：按效果图重排、篝火、夜景灯光 | `gongshengdao_scene_v4.py` | `evidence/scene/` | ✅ |
| T-A-03 | 人物导入、卡通材质、描边、骨骼链重建 | `import_character.py`、`animate_loop.py` | 眨眼 / 手臂检查渲染 | ✅ |
| T-A-04 | 站立待机 192 帧循环（呼吸、转头、眨眼、袖口补偿） | `animate_loop.py` | 循环首尾 0.23° | ✅ |
| T-A-05 | Mixamo 重定向 15 个动作 + 白模预览 | `retarget_mixamo.py` | `evidence/motion/` | ✅ |
| T-A-06 | 斗篷物理摆动 v1 → v2 | `cloth_sim.py` | `evidence/cloth/` | ✅ |
| T-A-07 | 魔法教室场景（交给外部 AI，按我们的画风提示词） | `magic_classroom.py` | `evidence/classroom/` 验收 PASS | ✅ |
| T-A-08 | 岛屿 15 个片段构建：中立姿势闭合、路径走路、坐姿贴合、裁剪区域 | `island_final/build_clips.py` | SPEC-DS-4/5 → `closure_report.json` | ✅ |
| T-A-09 | 渲染与合成流水线（裁剪渲染、遮罩、比值阴影、WebM） | `render_island.py`、`compose_island.py` | SPEC-DS-6 → `compose_check.jpg` | ✅ |
| T-A-10 | Windows 正式渲染 3 时段 | `output/video/`：3 段背景 + 26 段人物 WebM + 26 段预览 + 3 份清单 | 55/55 视频，合成 / 编码 0 错误（`evidence/island_final/windows_compose_report.md`） | ✅ |
| T-A-11 | 叠加预览逐段检查穿模 / 滑步 / 悬空 | 检查记录 | ~~SPEC-DS-7~~ | 取消（用户 12-21 定，规约删除）：抽帧未见明显穿模，逐段复核不做了 |
| T-A-12 | 木屋室内场景 + 学习 / 完成任务 / 睡觉 / 起床动作 | `cabin_interior/`：9 段背景 + 14 段人物 WebM + 预览 + `clips_cabin.json` | Windows 全量渲染与合成复核通过（`docs/04_Harness/木屋室内成品检查.md`） | ✅ |
| T-A-13 | 魔法教室人物动画：伊蕾娜 B5_listen 听课循环、老师 T1_lecture 讲课循环 / T2_pace 踱步、黑板板书，三层渲染与合成 | `classroom_anim/`：1 段背景 + 3 段人物 WebM + 3 段预览 + 清单 | 合成 / 编码 0 错误，透明通道核验通过（`evidence/classroom_anim/成品检查报告.md`） | ✅ |
| T-A-14 | 老师头发 / 裙带 / 蝶翼摆动（只重渲老师两段） | — | — | ⬜ 可选 |

## 2. P1 排程
| 编号 | 任务 | 验证 | 分支 | 状态 |
|---|---|---|---|---|
| T-P1-00 | 应用骨架：Electron + Vue 3 + TypeScript、SQLite 迁移、Vitest、日志、Python 子进程骨架、shared 事件与类型 | 能启动；测试通过；主进程与 Python 子进程互通 | 1 app-scaffold | 🟡 Mac 上三项都通过（`evidence/app_scaffold/`）；Windows 上待跑一次 `npm test` 和 `npm run smoke` |
| T-P1-01 | 任务数据模型与 SQLite 表（task、routine、schedule_block，另加 daily_reduction 存已同意的每日必做减量） | 建表脚本 + 读写单测 | 4 scheduler | ✅ Mac 上通过：迁移 004（四张表 + 开题 4.3 的默认作息四项）、排程设置存 settings 的 `schedule.config`、数据接口 `app/main/db/schedule.ts`（含 `replan` 写库）；13 个数据库测试（`tests/schedule-db.test.ts`）。**Windows 上还没跑过** |
| T-P1-02 | 空闲时段计算（作息窗口 − 课程 − 固定项 − 缓冲） | SPEC-SC-1 示例对拍 | 4 scheduler | ✅ 开题 4.3 第 8 周周四三段与报告一致，带逐段计算过程（`evidence/scheduler/spec_sc1.json`）；`app/shared/schedule/free.ts` |
| T-P1-03 | 三轮排程（课程作业按截止时间从早到晚 → 每日必做 → 可调整活动）；单段 30–60 分钟、同一作业两段隔 20 分钟、按天分配量；只排当前时刻之后；放不下的标出来、每日必做给减量建议 | SPEC-SC-4 | 4 scheduler | ✅ `app/shared/schedule/plan.ts`（纯函数）；开题 4.5 按截止优先重算并与原顺序对比、分配量、分段、减量、保留块等固定用例（`evidence/scheduler/cases.json`）；200 组分段规则 0 违反 |
| T-P1-04 | 随机数据生成器 + 200 组无重叠 / 确定性测试 | SPEC-SC-2/3 | 4 scheduler | ✅ `tests/helpers/schedule-gen.ts` + 独立逐分钟校验器 `app/shared/schedule/check.ts`：200 组 0 重叠、两次运行 0 差异、打乱输入顺序 0 差异（`evidence/scheduler/property_200.json`） |
| T-P1-05 | 截止风险判断 | SPEC-SC-4 | 4 scheduler | ✅ `app/shared/schedule/risk.ts`：shortfall（按排程实际还差的，> 0 即风险）+ gap（开题 4.8 公式）；200 组里截止前排不完的作业 79/79 有风险提示，开题 4.8 例子 gap 40 |
| T-P1-06 | 待办卡界面（勾选、进度）、表单录入任务、作息设置页 | 手动演示 | 5 todo | ✅ Mac 上通过：今日待办页（待办卡 + 全部任务）、录入表单、「整个写完了吗」、设置 → 作息；主进程 `app/main/todo.ts`（改库 + 重排一个事务，勾选扣时、发 task_done、等待反馈 / 没做 / 撤销、写完了吗、同意减量、跨天重排）；迁移 005（块 id 只增不复用），replan 保留没挪动的块的 id；77 个待办测试（勾选扣时、还有剩余回队列、等待反馈、完成事件、SPEC-0-4 断网）、`npm run smoke` 加 todo 一项在页面里点一遍；截图和流程记录在 `evidence/todo/`。**Windows 上还没跑过；关掉 Wi-Fi 的人工断网演示留到 26 号** |
| T-P1-07 | 临时活动与重排确认（三行卡片，确认才生效） | SPEC-SC-6 | 6 reschedule-confirm | ✅ Mac 上通过：迁移 006（event、schedule_block.pinned）；主进程 `app/main/reschedule.ts`（出方案在一定回滚的保存点里试算、不写库；确认时按现在重算，一致才写；暂不调整钉住冲突段；放弃什么都不写）；临时活动、调课增删、每日必做减量、标红段重新安排都走「原安排 / 新增活动 / 建议调整」三行卡片，没有要挪的直接生效；待办卡显示临时活动、冲突段标红并可重新安排；SPEC-SC-6 三个场景 + 调课 2 个 + 减量 3 个 + 过时 / 过期 / 已开始等用例，`npm run smoke` 加 reschedule 一项在页面里走一遍；证据在 `evidence/reschedule_confirm/`。**Windows 上还没跑过** |
| T-P1-08 | 提醒定时器：开始提醒、进度询问、截止风险动态间隔、系统通知、向桌面发事件 | 手动演示 | 7 reminders | ✅ Mac 上通过：迁移 007（reminder、risk_alert）；主进程 `app/main/reminders.ts` 每 30 秒 / 启动 / 睡眠唤醒按现在的状态算到点的提醒（不排定时器，纯函数 `@shared/reminders` 的 `dueReminders`，时钟可注入）：上课前、阶段开始前（提前量可设）、阶段结束 10 分钟没勾问进度（每段一次，不推断做完、不顺延）、截止风险 3 小时 → 1 小时 → 30 分钟且不短于最短间隔、过了截止只说一次、「知道了」不解除、「暂停到今晚 / 明早」、睡觉时段（作息的不再安排 → 开始安排）只记不弹、过期不补发；截止风险同时发系统通知，其余只在应用内；`reminder` / `deadline_risk` 事件补了 `reminderId`、`gapMinutes`、`overdue`；今日待办页和首页的提醒条、左边栏个数、设置 → 提醒；两组测试 47 个 + `npm run smoke` 的 reminders 一项；证据在 `evidence/reminders/`，手动演示用 `node scripts/reminder-demo.mjs`。系统通知的手动截图没拿到：开发版（没签名的 Electron）没有出现在 macOS 的通知列表里，主进程日志里是 `notified: true`；截图留到 25 号打包出安装包后补。**Windows 上还没跑过（系统通知要设 AppUserModelID，25 号打包时做）** |

## 3. P2 课表识别
| 编号 | 任务 | 验证 | 分支 | 状态 |
|---|---|---|---|---|
| T-P2-01 | 收集 10 张课表并人工标注真值 | 数据集 | 8 timetable-import | ✅ 合成课表生成器 + 真值（`services/ocr/tools/make_synthetic.py`，4 份进了测试夹具）、准确率脚本 `npm run evidence:import`（真实集放 `~/Desktop/共生岛/课表测试集/`）；用户提供的真实课表 1 张全对（`evidence/timetable_import/real_check.json`）（用户 12-02 定：合成课表 24 张 + 真实课表 1 张的结果算通过） |
| T-P2-02 | 预处理 + 表格线检测切单元格 | 10 张切格成功率 | 8 timetable-import | ✅ Mac 上通过：`services/ocr/timetable/preprocess.py`（透视校正、缩放、二值化）、`grid.py`（横竖线、补外框、合并单元格行跨度）；合成的有线截图、拍照 12 张都切格成功，Python 单元测试 7 个（`services/ocr/tests/`）。真实课表待测；**Windows 上还没跑过** |
| T-P2-03 | PaddleOCR 子进程 + JSON 通信 | 单元格文字输出 | 8 timetable-import | ✅ RapidOCR（PaddleOCR 的 PP-OCRv6 模型，ADR-010）：`timetable.recognize / deps / warmup`，输出带置信度和坐标的 JSON（`docs/04_Harness/课表导入说明.md`）；同一张图两次结果逐字节一致；依赖在 `.venv`，没装时服务照样起来。**Windows 上还没跑过（PyInstaller 打包在 15 号）** |
| T-P2-04 | 字段解析（课程名 / 教师 / 周次 / 教室） | SPEC-TT-2 | 8 timetable-import | ✅ `app/shared/timetable-import/`（表头、字段、O/l 纠正、一格两门拆分、去掉教学班号、格子里的「1-2节」定节次）；合成课表字段级准确率 96.9%、真实课表 1 张 100%，61 个字段规则测试 |
| T-P2-05 | 兜底：坐标聚类、多模态模型 | SPEC-TT-4 | 8 timetable-import（坐标聚类）、9 chat（多模态） | ✅（8 号）坐标聚类；✅（9 号）多模态：`ImportService.setVlm(makeVlm(llm))` 接上通义千问 VL，「没认出来」时同意后「用 AI 识别」进核对页、AI 核验对比，本机假接口测试全过（`tests/import-vlm.test.ts`）。真实课表 + 真密钥的 AI 核验做过（TT-7 ✅）；「没认出来 → 用 AI 识别」的真实调用 12-18 在 Windows 安装版上补了：1 次请求，qwen3-vl-plus 3.1 秒，字段全对（`evidence/release/windows_20261218_online/`） |
| T-P2-06 | 核对页（标黄规则） | SPEC-TT-5/6 | 8 timetable-import | ✅ Mac 上通过：`/timetable/import`（左原图 + 框、右网格、编辑、AI 核验不一致并排采用）、设置 → 课表导入（AI 核验开关 + 同意）；替换 / 追加两种保存（保留时段 id 和调课记录）；SPEC-TT-5、TT-6 ✅；smoke 12 项全过（`evidence/timetable_import/`）。**Windows 上还没跑过** |
| T-P2-07 | 课表数据表、教学周与节次换算、按天查课 | SPEC-TM-1/2 | 2 timetable-core | ✅ 迁移 002、`app/shared/timetable/`、`app/main/db/timetable.ts`；调课由 3 号接上（`evidence/timetable_core/`） |
| T-P2-08 | 周次位图解析（从 T-P2-04 拆出） | SPEC-TT-3 | 2 timetable-core | ✅ `app/shared/timetable/weeks.ts`，45/45 |
| T-P2-09 | 调课覆盖（从 T-P2-07 拆出） | SPEC-TM-3 | 3 course-override | ✅ Mac 上通过：迁移 003（course_override）、叠加规则 `app/shared/timetable/day.ts`、录入检查与描述 `override.ts`、数据接口 `app/main/db/overrides.ts`（14、6 号复用）；设置 → 调课页，周视图和今日课程卡标出调课；SPEC-TM-3 逐步核对 9/9（`evidence/course_override/`）。**Windows 上还没跑过** |
| T-P2-10 | 课表周视图、手动录入、今日课程卡组件 | 手动演示 | 2 timetable-core | ✅ Mac 上 `npm run smoke` 的 timetable 检查走通 + 截图（`evidence/timetable_core/smoke_darwin_*.png`）；Windows 上还没跑过 |

## 4. P3 AI 聊天
| 编号 | 任务 | 验证 | 分支 | 状态 |
|---|---|---|---|---|
| T-P3-01 | 模型调用层（主 / 备切换、流式输出） | SPEC-AI-4/5 | 9 chat | ✅ Mac 上：`app/main/llm/`（OpenAI 兼容、流式 SSE、DeepSeek → 通义千问 → 离线回复，10 秒无首字 / 出错 / 断流切换，密钥 safeStorage，日志只记模型、耗时、工具名、是否切换），本机假接口测试全过，SPEC-AI-5 ✅（`evidence/chat/`）。12-02 真密钥：两家测试连接都通，50 次首字中位数 1110 ms（SPEC-AI-4 ✅，`latency.json`）；故意填错密钥的切换演示待补；Windows 上还没跑过（safeStorage 用 DPAPI、net.fetch 走系统代理，15 号验） |
| T-P3-02 | 聊天窗口与上下文拼接（课表、待办、记忆、人设） | 对话样例 | 9 chat | ✅ Mac 上：右边聊天面板接真数据、流式逐字、停止；迁移 008（chat_message、chat_summary），记录只在本机；上下文「人设 → 规则 → 日程快照 → 记忆空位 → 摘要 → 最近 20 轮」≤ 6000 字；伊蕾娜人设卡；smoke 的 chat 一项全过。12-02 用户和真模型聊过（8 句，首字中位数 1550 ms，`real_run.json` 只记耗时）；记忆、老师人设在 11 号；Windows 上还没跑过 |
| T-P3-03 | 工具调用：新增任务、记录进度、调课 + 口头答应检测 | SPEC-AI-1/2、SC-5 | 10 chat-tools | ✅ Mac 上完成：6 个工具（`app/main/chat-tools.ts`）接 TodoService / RescheduleService，查询直接执行、新增出结果卡片可撤销、改动出待确认卡片；耗时必须是用户说过的、截止晚于现在（主进程硬检查）；「嘴上答应」检测后重新生成；迁移 009（chat_card）；本机假接口 SPEC-SC-5 10/10、SPEC-AI-2 5/5，95 个测试、smoke 14 项全过；12-02 真模型（deepseek-flash）话术集 45 句全过：AI-1 30/30、闲聊误触发 0，SC-5 10/10 追问，AI-2 5/5（`evidence/chat_tools/`）。**Windows 上还没跑过（15 号）** |
| T-P3-04 | 记忆抽取、检索、删除 | SPEC-AI-3（删除部分） | 11 memory | ✅ Mac 上完成：迁移 010（memory）；停 10 分钟用模型抽取（`purpose: 'memory'`）、本地合并去重（余弦 ≥ 0.85，真 bge 标定）、bge-small-zh-v1.5 在识别服务里本地向量化（`services/ocr/memory/`，没加依赖；模型文件不进 Git，`fetch_embed_model.py` 下载）、没模型时退回二元组并在好了以后补算；0.6 / 0.25 / 0.15 检索前 5 进上下文 ≤ 800 字；设置 → 人物「删除全部记忆」连聊天记录清空、课表任务保留；SPEC-AI-3 删除部分本机假接口和 12-02 真模型都是 0 次提及（`evidence/memory/`）。**Windows 上还没跑过（15 号 PyInstaller 要把 bge 模型带进 resources/models，`embed.*` 也要在 Windows 的识别服务里跑一遍）** |
| T-P3-05 | 人物主动消息：进度询问、截止风险、记忆到期跟进、每日问候（跟进从 T-P3-04 拆出） | SPEC-AI-3（跟进部分） | 11 memory | ✅ Mac 上完成：`ChatService.speak` 人物先开口（流式、存 chat_message 标 proactive、不给工具、断网模板）；问进度 / 截止风险接 7 号 `ReminderService.setWriter`（新的 `after`），人物说完回写提醒条；记忆到期跟进只问一次、过 3 天不问；每天第一次问候（12 号以前用主窗口获得焦点代替回到桌面）；关心类每小时最多一条、睡觉时段不说、正在聊就排队；SPEC-AI-3 跟进部分本机假接口和 12-02 真模型都是 3/3 按时各 1 次。12 号已把「回到桌面」换成真的（桌面从被挡住变成露出来，`DesktopService.onArrive`）。**Windows 上还没跑过** |
| T-P3-06 | 人设卡（伊蕾娜、老师）与切换 | 规约里没有对应条目 | 11 memory | ✅ Mac 上完成：Alice 老师人设卡（用户 12-02 定的名字）、聊天面板顶上切换、设置 → 人物；聊天记录按人物分、记忆共用、回复中不能切、岛屿画面不切；`tests/persona.test.ts`、smoke 的 memory 一项。老师头像 `public/local/teacher.png` 不进仓库，用户自己放。**Windows 上还没跑过** |

## 5. P4 桌面
| 编号 | 任务 | 验证 | 分支 | 状态 |
|---|---|---|---|---|
| T-P4-01 | 桌面层窗口：嵌入壁纸层、Explorer 重启后恢复、普通窗口兜底、托盘（ADR-008） | SPEC-DS-1 | 12 desktop-window | ✅ **Windows 11 24H2（build 26100.9711）实机通过**（12-04、12-09 两轮，ADR-008 改为已接受）：窗口树判断布局，24H2 分层子窗口插在 `DefView` 下面，图标在画面上面；Win+D、虚拟桌面、锁屏后都在；资源管理器重启会把进程带崩（Chromium 内部，拦不住）→ 看门狗约 9–11 秒重新拉起、补发 `0x052C` 重新嵌入；koffi 在 asar 里可用；托盘、Ctrl+Alt+G、普通窗口兜底。Mac 用 `type: 'desktop'`。证据 `evidence/desktop_window/`（Windows 两轮的验证工具结果、`npm run evidence:desktop`、smoke 16 项）。12-13 补测显示缩放（100% → 125% → 100%）：画面跟着重新摆放，但发现画面左右各露 7 px 原壁纸、125% 时鼠标坐标没按缩放换算，已修（`thickFrame: false`、按客户区和显示器缩放换算），12-13 复测通过（边上不再露壁纸、`inset` 0、125% 点得中）。Win10 / 23H2 经典布局不测（用户 12-21 定） |
| T-P4-02 | 视频播放器：背景循环 + 人物层（双 video 交替）+ 读 clips JSON | SPEC-DS-3/6 | 13 player | ✅ Mac、Windows 都通过（12-13）：三个场景的清单统一读成 `SceneManifest`、视频目录按场景设（设置 → 资源目录）；每条轨道三个 `<video>` 轮换、按 `requestVideoFrameCallback` 帧号换段、不用 `loop`；人物层按 cover 贴到 x / y（smoke 非 16:9 窗口误差 0.01 px）；教室两层、木屋机位与 `fade_mode: player`；窗口重建按进度接着播。Mac 原速自动验收 292 秒：背景中位 24 fps、丢 12 帧、60 次换段 0 次等待、CPU 中位 3.2%（`evidence/player/acceptance_darwin.json`）。Windows 11 24H2 壁纸层原速复测（12-13，`evidence/player/windows_20261213/`）：自动验收 15/15、294 秒，60 次换段 0 次等待、换段时每帧间隔中位 41.7 ms（P95 47.2），背景 35 圈里 28 圈完整 192 帧、回绕最大 75 ms，背景 / 人物中位 24 fps（4 个单秒低于 20：启动和三次换时段，下一秒恢复），CPU 中位 3.8%，GPU 进程用了 VideoDecode 引擎（最高 4%）。复测发现**桌面待办卡被视频盖住**（视频的 z-index 没隔离，卡片看不见但点得到），已给视频层加 `isolation: isolate`，smoke 加了「卡片在视频上面」的检查（不修时能复现、修后通过）；更新包 5 复查通过（`evidence/player/windows_20261213_update5/`）：100% / 125% / 回到 100% 三档卡片和帧率都看得见、真实鼠标勾选生效，夜→早过渡 13.5 秒里 166 次截卡片区域全部一样（不闪）；同轮原速自动验收再过 15/15、换段每帧间隔 P95 44.5 ms、丢帧计数不再往回掉 |
| T-P4-03 | 人物状态机（事件 > 日程 > 时段，位置图走路） | SPEC-DS-9 | 13 player | ✅ Mac、Windows 都通过（12-13）：岛屿 / 教室 / 木屋三个纯函数状态机（`app/shared/player/`），片段图找路、事件队列（风险优先、90 秒过期）、空闲插入、篝火旁来事件起身走回；1 万步随机长跑 0 错误（`soak.json`）、场景序列（`fsm_scenarios.json`）；调试面板逐个触发的自动验收 15/15（真视频原速）。日程驱动的场景串联是 14 号（T-P4-06）。Windows 11 24H2 壁纸层原速复测（12-13，`evidence/player/windows_20261213/`）：自动验收 15/15、294 秒，60 次换段 0 次等待、换段时每帧间隔中位 41.7 ms（P95 47.2），背景 35 圈里 28 圈完整 192 帧、回绕最大 75 ms，背景 / 人物中位 24 fps（4 个单秒低于 20：启动和三次换时段，下一秒恢复），CPU 中位 3.8%，GPU 进程用了 VideoDecode 引擎（最高 4%） |
| T-P4-04 | 时段光照切换 | SPEC-DS-2 | 13 player | ✅ Mac、Windows 都通过（12-13）：早 = 作息开始到 11:00、午 11–17、夜 17 点以后（每 5 秒看系统时间）；只在 A1 / C3 循环边界背景和人物一起交叉淡化 24 帧；自动验收里 早→午、午→夜、夜→早 三次都按规则切换、0 次等待。Windows 11 24H2 壁纸层原速复测（12-13，`evidence/player/windows_20261213/`）：自动验收 15/15、294 秒，60 次换段 0 次等待、换段时每帧间隔中位 41.7 ms（P95 47.2），背景 35 圈里 28 圈完整 192 帧、回绕最大 75 ms，背景 / 人物中位 24 fps（4 个单秒低于 20：启动和三次换时段，下一秒恢复），CPU 中位 3.8%，GPU 进程用了 VideoDecode 引擎（最高 4%） |
| T-P4-05 | 鼠标转发：桌面上的卡片可悬停 / 勾选，人物可点（ADR-008） | 手动演示 | 12 desktop-window | ✅ **Windows 11 24H2 实测**（12-04、12-09）：`sendInputEvent` 在未聚焦的壁纸窗口里悬停、点击都生效（Raw Input 旁听左键），合成事件兜底也能用，被挡住时漏转发 0 次、桌面右键菜单正常；12-09 最终验收用真实鼠标在桌面待办卡上勾掉一项、在桌面上答「写完了」，日志有 `task_done`。验收时发现主窗口新建的任务桌面卡要 30–60 秒才出现，已修（`TodoService.onChange` 通知所有窗口重读，smoke 桌面页开着时新建任务 105 ms 出现），12-13 Windows 复测 101–140 ms 出现。12-13 改成 125% 缩放后点不中（坐标没换算），100% 时也偏 7 px，已修，同日复测 100% 点右边缘、125% 点中心都勾上。12-13 Mac 贴桌面模式亲手悬停、勾选、答「写完了」也生效。人物可点等 13 号有人物层 |
| T-P4-06 | 日程状态推导与三场景串联（岛屿 ↔ 教室 ↔ 木屋） | SPEC-DS-9 | 14 day-flow | ✅ Mac、Windows 都通过（Mac 12-14，Windows 11 壁纸层 12-14 / 12-15 三轮）：日程状态纯函数（`@shared/dayflow`，上课 > 睡觉 > 学习 > 起床 > 空闲，课间 ≤ 20 分钟、学习间隔 ≤ 15 分钟连起来）+ `DayFlowService` 变了才发 `schedule_state`；播放器按日程换场景（回到能离开的循环 → 12 帧淡出 → 空场 → 新场景淡入），白天学习也进木屋、白天截止风险挥手后进木屋、夜里 B4 跑到门口直接进木屋、起床流程走完再走；1 万步随机日程 / 事件长跑 0 错误、227 次换场景（`evidence/day_flow/flow_soak.json`）；真视频原速自动验收 23/23（13 号 15 步 + 一天 8 步，98 次换段 0 次等待，`acceptance_darwin.json`）；顺带修了 13 号两处：D2 每圈都淡入淡出、B6 连着播。**12-14 Windows 11 壁纸层复测**（更新包 7）：自动验收 23/23、468 秒、98 次换段 0 次等待、背景 / 人物中位 24 fps、用上 GPU 视频解码（`evidence/day_flow/windows_20261214/`） |
| T-P4-07 | 桌面卡片（今日课程、今日待办）与人物气泡 | 手动演示 | 14 day-flow | ✅ Mac、Windows 都通过（Mac 12-14，Windows 11 壁纸层 12-14 / 12-15 三轮）：今日课程 + 今日待办卡可选四个角、可收起（托盘「卡片位置」、设置 → 外观）；睡觉时换晚安卡；「整个写完了吗」、重排确认卡、点人物的输入条弹在桌面图标上面的浮层窗口；点人物按像素透明度判断、头顶气泡流式显示（人物不在画面上时放卡片旁边）；smoke 新加 dayflow 一项（晚安卡、换角、两种浮层、气泡）18 项全过（`evidence/day_flow/smoke_darwin.json`）。**12-14 Windows 11 壁纸层复测**（更新包 7）：100% / 125% 真实鼠标勾选都命中、浮层在图标上面且能打字、四个角和收起都对（每个角都有图标挡一部分，用户测试副本选了右下）、点伊蕾娜 / Alice 能开输入条、晚安模式人物躺下；发现三个问题已在 Mac 修好、smoke 加了检查：「还有剩余」20、30 分钟提交不了（`step=5`）、晚安卡用了旧课表、输入条盖住回复。12-15 更新包 8 复查：三项都通过（20 / 30 分钟能交、改课名后晚安卡不重载就更新、回复在输入条里显示），同轮又发现三个小问题已修（减弱动态效果时说完的气泡马上透明、窄卡片上课名 / 任务名被挤成一个字、减弱动态效果时换场景多算丢帧）（`evidence/day_flow/windows_20261215/`）；12-15 更新包 9 复查这三项都通过：关着动画效果时头顶气泡看得见、约 8 秒消失，窄卡片名字完整，换场景不再跳丢帧（105 → 2），自动验收 23/23（`windows_20261215_update9/`）。测试者的系统模拟点击没打开确认框（悬停命中），本轮没改转发代码，以 12-14 真实鼠标的结果为准 |
| T-P4-08 | 性能与省电：遮挡 / 全屏暂停、电池静态、帧率计数（从 T-P4-04 拆出） | SPEC-DS-10 | 12 desktop-window | ✅ **Windows 11 24H2 实测**（12-04、12-09）：播放时约 24 fps（19–25，最高不超过 25）、本应用 CPU 平均 1.3–2.4%、最高 2.9%；最大化窗口、Chrome F11 全屏都判断为被挡住并暂停（0 fps），还原 / 退出后恢复；锁屏暂停；电池（台式机用托盘的模拟开关）静态 0 fps；托盘「导出性能记录」出每秒时间线。任务管理器同框截图没拿到，用 Windows 性能计数器采样代替（本应用合计 0.4–1.2% 系统 CPU，GPU 最忙引擎 2–4%） |

## 6. P5 交付
| 编号 | 任务 | 验证 | 分支 | 状态 |
|---|---|---|---|---|
| T-P5-01 | Windows 安装包（electron-builder + PyInstaller）、首次启动向导 | SPEC-DL-1 | 15 release | ✅ 未签名 NSIS 安装包（`cn.gongshengdao.app`，可选安装目录，不带视频）、PyInstaller 识别服务带 RapidOCR 和 bge 模型；首次启动向导（欢迎 → 视频目录 → 学期 → 作息 → 模型密钥 → 导入课表 → 完成，Q 版小魔女陪着讲）；Windows 11 测试机安装 / 启动检查 19/19 / 卸载都通过（`evidence/release/windows_20261216_install/`）；另一台电脑据用户转述正常，没有记录 |
| T-P5-02 | 按验收规约逐条测试并补齐证据（含断网、抓包、断主模型） | SPEC-0-1～0-4 | 15 release | ✅ 38 条：37 ✅、1 🟡（DL-3 报告等模板；用户 12-21 定删掉 DS-7、DS-1 不测 Win10），汇总在 `evidence/release/验收总表.md`；Windows 抓包（12-18，NetLog + 进程连接采样）、主模型密钥失效切换、拔网线断网（12-21）都通过；顺带修了资源管理器重启的崩溃 |
| T-P5-03 | 演示流程与项目报告 | SPEC-DL-2/3 | 15 release | 🟡 完整演示 12-21 Windows 实机一次走通（导入课表 → 桌面卡勾选 → 人物欢呼，`evidence/release/windows_20261221_onsite/`）；项目报告等用户给模板 |
