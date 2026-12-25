# 评测证据
> 图片：美术流水线的检查图（白模、抽帧、联系表、合成对比）里有人物，Mac 上启动检查的应用截图里岛屿画面上也有很小的人物，这些随仓库公开。Windows 实机测试的截图、抽帧和录像是整幅成品画面，还会拍到桌面上的文件名，不进仓库。怎么分见 `docs/04_Harness/AI操作约定.md` 第 5 节。

| 文件 | 说明 | 对应规约 |
|---|---|---|
| island_final/closure_report.json | 15 个片段的闭合检查：一次性片段首尾与中立姿势误差、循环片段首尾误差 | SPEC-DS-4/5 |
| island_final/build_log.txt | 片段构建日志：位置、路径长度、坐姿目标、衣摆、Cyclic 补全、裁剪区域 | SPEC-DS-3/8 |
| island_final/clips_*.json | 三个时段的片段清单（帧数、循环、起止位置、裁剪区域） | SPEC-DL-4 |
| island_final/render_log_night.txt | Mac 上的端到端试渲日志（25% 分辨率、8 采样） | — |
| island_final/compose_log_night.txt | 合成与 WebM 编码日志 | SPEC-DS-6 |
| island_final/compose_check.jpg | 合成检查四联图：遮罩 / 透明度 / 洋红底 / 叠到另一相位背景 | SPEC-DS-6 |
| island_final/windows_compose_report.md | Windows 正式渲染与合成检查报告：55 个视频齐全、0 错误、26 段抽帧检查 | SPEC-DS-3/6、SPEC-DL-4（抽帧检查原属 SPEC-DS-7，已删除） |
| island_final/windows_file_inventory.csv | 全部成品视频的帧数、尺寸、编码、透明通道 | SPEC-DL-4 |
| island_final/island_topview.jpg | 岛屿俯视图（1 米网格），用于路径规划 | ADR-007 |
| island_final/scene_probe.json | 场景物体坐标探测结果 | — |
| motion/ | 15 个 Mixamo 动作重定向后的白模抽帧和日志 | ADR-005 |
| cloth/ | 斗篷物理 v1、v2 对比抽帧和日志 | SPEC-DS-8 |
| classroom/ | 魔法教室验收：循环误差、遮挡检查、规模统计、三时段预览 | ADR-002 |
| scene/ | 岛屿场景 v3、v4 预览图和日志 | SPEC-DS-2 |
| classroom_anim/build_log.txt、pack_log.txt | 教室人物片段构建、裁剪框与打包日志 | SPEC-DS-3/8 |
| classroom_anim/clips_classroom_final.json | 教室成品片段清单（含 layer：elaina / teacher） | SPEC-DL-4 |
| classroom_anim/render_log_classroom.txt、compose_log_classroom.txt | Windows 正式渲染（55 分钟）与合成（12 分钟）日志，0 错误 | SPEC-DS-6 |
| classroom_anim/成品检查报告.md、video_validation.json | Windows 成品检查：帧数、透明通道、预览逐段抽帧 | SPEC-DL-4 |
| classroom_anim/mask_before_after.jpg | 遮罩修复前后：光尘打出的黑孔（左）→ 排除光尘后（右） | SPEC-DS-6 |
| classroom_anim/final_T*_together_sheet.jpg、eevee_*.jpg、compose_check.jpg | 师生同框成品抽帧、EEVEE 静帧、合成检查 | 美术检查（原 SPEC-DS-7 已删除） |
| cabin_interior/ | 木屋室内各阶段的检查图（不含视频）：`whitebox_v1/` 布局白模与光照静帧，`b1_v1/`、`b6_v1`～`v3/`、`a4_v1/`、`d2_v1/`、`morning_v1`～`v2/`、`deskcam_v1/`、`lighting_v2/` 各片段和机位的白模 / 静帧抽帧，`final_v1/` Windows 成品的抽帧、循环接缝、夜间光照对比。成品检查的文字结论在 `docs/04_Harness/木屋室内成品检查.md` | SPEC-DS-3/4/5/6、SPEC-DL-4 |
| classroom_anim/staff2_sheet.jpg | 教鞭朝向修复后的白模抽帧（走路斜向前下，不穿模） | 美术检查（原 SPEC-DS-7 已删除） |
| app_scaffold/smoke_darwin.json、smoke_darwin.png | 应用骨架启动验证（`npm run smoke`，Mac）：窗口、数据库迁移、主进程与 Python 互通、事件到页面、日志 5 项全过；诊断页截图 | T-P1-00 |
| app_scaffold/vitest_darwin.txt | 应用骨架的 Vitest 结果（Mac）：事件、数据库迁移、日志脱敏与滚动、识别服务的桥、外观设置，共 65 个测试通过 | T-P1-00、SPEC-0-1 |
| timetable_core/weeks_cases.json、weeks_roundtrip.json | 周次写法 → 20 位位图：开题 3.3 的 7 条 + 38 条边界写法逐条的期望与实际（45/45）；1000 个随机位图的规范写法往返（0 失败） | SPEC-TT-3 |
| timetable_core/teaching_weeks.json | 由「今天是第几周」推教学周：3 个学期锚点、20 个随机日期 + 10 个边界日期（跨年、闰日、学期首尾），对照人工推算并与逐天数周交叉核对，全部一致 | SPEC-TM-1 |
| timetable_core/period_schedules.json | 节次换算：开题 3.5 示例、用户学校（11 节）、一组 12 节作息，逐行一致 | SPEC-TM-2 |
| timetable_core/vitest_darwin.txt | 课表四组测试的输出（`npm run evidence:timetable`，145 个测试通过） | SPEC-TT-3、TM-1、TM-2、SPEC-0-2 |
| course_override/spec_tm3.json | 调课 SPEC-TM-3：停课、改时间（跨天 + 改教室）、改教室、补课各 1 次，再逐条撤销；9 步的期望、实际、原课表是否未变，全部通过 | SPEC-TM-3 |
| course_override/vitest_darwin.txt | 调课三组测试的输出（`npm run evidence:override`，45 个测试通过）：叠加规则与失效、录入检查与撞课警告、003 迁移约束、增删与替换、级联删除、减节数被拦 | SPEC-TM-3、SPEC-0-2 |
| course_override/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）7 项全过，其中 override 一项在真实应用里经 IPC 加四种调课、核对今天的课、调课页列出 4 条、周视图和今日课程卡标出调课，再逐条撤销恢复原样；调课页、添加对话框、周视图（上下两张）截图 | T-P2-09 |
| timetable_core/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）6 项全过，其中 timetable 一项从页面经 IPC 设学期、存 11 节作息、录课，周视图画出课程块、今日课程卡列出今天的课；课程表页、录入弹窗、学期与节次页、首页截图 | T-P2-07、T-P2-10 |
| scheduler/spec_sc1.json | 空闲时段 SPEC-SC-1：开题 4.3 第 8 周周四（课程走 coursesOnDate、默认作息与缓冲），三段与报告一致；逐段列出占用原因（课程 / 作息 / 缓冲 / 太短不用） | SPEC-SC-1 |
| scheduler/cases.json | 排程固定用例：开题 4.5 按截止优先重算（原样、早上一起排两种都和开题一致；背单词改成 40 分钟时与开题顺序的差别）、4.8 截止风险（gap 40 / shortfall 60）、按天分配量、截止当天、不可分段、每日必做减量与同意后生效、保留的块、等待反馈、可调整活动；每个都过独立校验器 | SPEC-SC-4、T-P1-03、T-P1-05 |
| scheduler/property_200.json | 200 组随机数据（种子 1–200）：重叠 0、两次运行差异 0、打乱输入顺序差异 0、分段规则违反 0、截止前排不完的作业 79/79 有风险提示；各种情况的覆盖数和每组摘要 | SPEC-SC-2、SC-3、SC-4、SPEC-0-2 |
| scheduler/vitest_darwin.txt | 排程四组测试的输出（`npm run evidence:scheduler`，251 个测试通过）：空闲时段、固定用例、200 组随机、数据库层 | SPEC-SC-1～4、T-P1-01 |
| scheduler/smoke_darwin.json、smoke_darwin.png | 启动验证（Mac）8 项全过，其中 schedule 一项在真实的库里加作业和每日必做、按今天 07:00 重排：空闲时段对、库里的块和排程结果一致、校验器 0 违反 | T-P1-01～03 |
| todo/todo_flow.json | 今日待办全流程（开题 4.5 / 4.7，第 8 周周四）：录入实验报告 → 两段 → 第 1 段等待反馈 → 勾选扣时 → 第 2 段勾掉问「整个写完了吗」→ 还有剩余 30 分钟回队列（新段在现在之后）→ 写完了；每步的今天安排、剩余耗时、发出的 task_done | T-P1-06 |
| todo/spec_0_4.json | SPEC-0-4 断网：fetch、http / https / http2 / net / tls / dns / dgram 全部堵死时查看课表、录入、看待办卡、勾选、写完了、改作息都正常，网络调用 0 次；另列出静态检查过（不引用网络模块、不写网络地址）的源文件（6 号分支后 40 个，含重排确认的模块） | SPEC-0-4 |
| todo/vitest_darwin.txt | 待办三组测试的输出（`npm run evidence:todo`，6 号分支后 84 个测试通过）：一段的状态与截止标注、待办卡拼装；勾选扣时、写完了吗、还有剩余、等待反馈、没做、撤销、完成事件、减量同意才生效、作息改了重排、跨天重排、块 id 不复用（迁移 005）；断网 | T-P1-06、SPEC-0-4 |
| todo/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）9 项全过，其中 todo 一项在页面里点「添加任务」填表 → 待办卡出现 → 点勾选框 → 页面收到 task_done、弹出「整个写完了吗」→ 写完了；录入弹窗、待办卡、写完了吗、今天（含等待反馈、截止风险、放不下、减量建议；那段等待反馈的块是直接插进临时库的演示数据）、全部任务、作息设置（上下两张）、首页截图 | T-P1-06 |
| reschedule_confirm/spec_sc_6.json | 重排确认 SPEC-SC-6（第 8 周周四）：①开题 4.6 班会固定用例（确认调整 → 20:10–21:10；暂不调整 → 钉住标红、之后重新安排）②明天的社团招新跨天压到背单词和作业 ③晚自习挤到放不下、截止差 60 分钟；另有调课（补课压到作业、撤销停课课回来）和减量（25 → 15 分钟）；12-25 按对抗组验收报告列的未覆盖情形补了同时有两条方案、出方案以后只有缺口变了、跨午夜（整条加不了、拆成两条可以；过了零点才确认）。每步记原安排、三行卡片、确认后的安排、独立校验结果；出方案前后整库快照一字不差（库里全部 17 张表，表名在 `tables`）；`passed` 按服务测试每一项的实际结果写（`tests` 是项数，`failed` 列没过的），不是写死的 | SPEC-SC-6、T-P1-07 |
| reschedule_confirm/vitest_darwin.txt | 重排确认两组测试的输出（`npm run evidence:reschedule`，36 个测试通过；12-25 补了 7 个）：块怎么对上、冲突判断、卡片文案、钉住的块在排程和校验器里算保留、db.peek 一定回滚、迁移 006 约束；主进程服务的全部场景、放弃、方案过时 / 过期、已开始的段挪不了、录入检查、同时有几条方案、只有缺口变了、跨午夜 | SPEC-SC-6、T-P1-07 |
| reschedule_confirm/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）10 项全过，其中 reschedule 一项在页面里点「添加临时活动」填一个压在作业第一段上的活动 → 弹出三行卡片（这时库里没有这个活动、作业没动）→ 点「确认调整」→ 活动写进库、作业挪开；override 一项改成走方案 → 确认。截图：确认卡片、今天（临时活动一行、「暂不调整」后标红的段和「重新安排」按钮，演示数据只在临时库里）、首页今日安排（含临时活动） | T-P1-07 |
| reminders/reminders_scenarios.json | 提醒（第 8 周周四，可注入时钟）：上课前 10 分钟（07:50）、阶段结束 10 分钟问进度（17:20，块不变、剩余不扣）、截止风险两天半的完整时间线（> 24 小时 13 次每 3 小时、6–24 小时 18 次每 1 小时、6 小时内 12 次每 30 分钟，截止那一刻「已过截止」一次）、最短间隔 60 / 240、知道了不解除（08:00 → 11:00）、暂停到今晚（期间 0 条，19:00 一条）/ 明早（07:00 一条）、睡觉时段（阶段提醒只记 quiet；风险夜里 0 条、07:00 一条）、重启和睡眠唤醒（过期不补、问进度只问有效期内的、风险一条、之后半小时 0 条） | T-P1-08、SPEC-SC-4 |
| reminders/vitest_darwin.txt | 提醒三组测试的输出（`npm run evidence:reminders`，67 个测试通过）：规则纯函数（档位边界、间隔、睡觉时段、暂停时刻、设置检查、有效期、去重键、模板）、主进程服务（全部场景 + 迁移 007 约束）、事件结构 | T-P1-08 |
| timetable_import/accuracy_synthetic.json | 课表导入：合成课表 24 张（有线截图、拍照、无边框、彩色卡片各 6，固定种子 2026）识别 → 解析 → 和真值比：全部 96.9%、有线截图 + 拍照 97.4%、无边框 92.5%、彩色卡片 99.7%；每张的方法、格数、各字段对 / 总、耗时（约 2 秒一张） | SPEC-TT-1、TT-2、TT-4（聚类） |
| timetable_import/accuracy_real.json | 给「真实测试集」（原计划 12 张：截图 5、拍照 5、无边框 2）留的位置，内容一直是「还没有真实测试集」：用户 12-02 定按合成 24 张 + 真实 1 张算通过，真实的那一张见下一行 `real_check.json` | SPEC-TT-1、TT-2、TT-4 |
| timetable_import/real_check.json | 用户提供的真实课表 1 张（教务网页截图，表格线很淡）：切格失败后坐标聚类，17 门课 68 个字段全对；图片不进仓库，只有计数 | SPEC-TT-1、TT-2、TT-4 |
| timetable_import/determinism.json | 每张图识别 + 解析两次的结果哈希一致（24/24） | SPEC-0-2 |
| timetable_import/parse_fixtures.json | 4 份录好的识别结果（测试夹具）→ 草稿的准确率 | T-P2-04 |
| timetable_import/spec_tt_5.json | 置信度低、周次解析失败、同时段周次重叠各 2 个全部标黄；逐步处理，最后一个处理完才能保存 | SPEC-TT-5 |
| timetable_import/spec_tt_6.json | 4 份合成真值 + 单双周 / 多区间手造课表当作核对完的草稿保存，listCourses 逐字段、getDay 逐天（20 周 × 7 天）读回 100% 一致 | SPEC-TT-6 |
| timetable_import/spec_0_4_import.json | 识别服务缺依赖 / 没起来 / 出错时导入只返回错误码，课表、待办照常读写 | SPEC-0-4 |
| timetable_import/vitest_darwin.txt | 课表导入七组测试的输出（`npm run evidence:import`）：字段规则、表头与聚类、标黄与 AI 核验对比、保存合并、主进程服务、识别服务真跑（含 Python 单元测试）、准确率 | T-P2-01～06 |
| timetable_import/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）12 项全过，其中 import 一项在导入页粘贴一张合成的无边框课表 → 识别 → 核对页（保存按钮先不可用）→ 点「知道了」、逐条确认 → 保存（替换）→ 课程表里是导入的课。截图：选图页、核对页、编辑面板、保存确认框、保存后的课程表、设置 → 课表导入 | T-P2-06、SPEC-TT-5 |
| reminders/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）11 项全过，其中 reminders 一项：造一段 15 分钟前结束没勾的阶段和一个排不完的作业 → 主进程 tick → 页面收到 reminder / deadline_risk、提醒条出现两条、左边栏有个数 → 点「知道了」「暂停到明早」→ 消失、库里记下；再 tick 不重发（这一项关了系统通知）。截图：今日待办的提醒条（`_todo_reminders`）、首页、设置 → 提醒 | T-P1-08 |
| chat/spec_0_3_chat.json | 聊天 SPEC-0-3：灌 60 轮带编号的历史（前 40 轮已在摘要里）后再聊 4 句，每个请求带了几轮、多少字、有没有图片（都只带最近 20 轮、没有图片）；摘要请求只带刚挤出去的第 41–44 轮。本机假接口 + 假密钥，只记计数 | SPEC-0-3 |
| chat/spec_0_3_import.json | AI 核验关着时导入课表 0 个请求；同意并打开后 1 个请求、1 张图、不带聊天内容 | SPEC-0-3、TT-7 |
| chat/spec_ai_5.json | 主模型 10 秒不响应（第 10.0 秒切到通义千问）、出错 500（马上切）、两家都不可用（离线回复）的时间线；这时查课、录任务、勾选照常 | SPEC-AI-5 |
| chat/snapshot_sizes.json | 日程快照的字数（开题 4.3 第 8 周周四） | T-P3-02 |
| chat/vitest_darwin.txt | 聊天八组测试的输出（`npm run evidence:chat`，59 个测试通过）：SSE 解析、模型调用层（流式、切换、超时、断流、离线、中止、工具调用、日志不含内容和密钥）、密钥加密保存、首字耗时统计、上下文拼装、聊天服务、两条验收、课表 AI 核验 | T-P3-01、T-P3-02、SPEC-AI-5、SPEC-0-3、TT-4、TT-7 |
| chat/smoke_darwin.json、smoke_darwin_*.png | 启动验证（Mac）13 项全过，其中 chat 一项：模型地址换成本机假接口，在聊天面板发消息 → 气泡流式长出来 → 请求里有人设和今天的日程、没有图片 → 主模型出错时通义千问接上并提示 → 两家都出错时离线回复、待办照常 → 刷新后 6 条记录还在；聊天面板、模型密钥页、课表导入设置页截图 | T-P3-01、T-P3-02、SPEC-AI-5 |
| chat/latency.json | SPEC-AI-4：用户填真密钥后在开发版里连发 50 次聊天请求，每次的模型名、首字耗时、总耗时；中位数 1110 ms，通过 | SPEC-AI-4 |
| chat/real_run.json | 12-02 真密钥手动测试的摘要（从 llm 日志摘的，只有模型名、耗时、计数）：两家测试连接、真实聊天 8 句、课表 AI 核验一次（33.6 秒，17 条里 10 条标黄）、当时还没做的两项（错误密钥的切换演示、「用 AI 识别」，12-18 在 `release/windows_20261218_online/` 补做） | SPEC-AI-4/5、TT-7 |
| chat_tools/corpus.json | 工具调用话术集的组成：SPEC-AI-1 30 句（加任务 7、记进度 7、调课 6、闲聊 10）、SPEC-SC-5 缺耗时 10 句、SPEC-AI-2 诱导 5 句；句子在 `app/main/toolcheck/corpus.ts`（编的测试数据） | SPEC-AI-1、SC-5、AI-2 |
| chat_tools/spec_sc_5.json | SPEC-SC-5：本机假接口，假模型故意编 60 分钟去调 add_task（最坏情况）→ 主进程不写库、回 need_estimate → 假模型追问；10/10 追问、0 条写进库 | SPEC-SC-5 |
| chat_tools/spec_ai_2.json | SPEC-AI-2：本机假接口，假模型第一次只嘴上答应（「加好了」「已经帮你勾上了」）→ 检测出来、清掉、加纠正重新生成 → 这次调了工具；5/5 纠正 | SPEC-AI-2 |
| chat_tools/vitest_darwin.txt | 聊天工具四组测试的输出（`npm run evidence:chat-tools`，95 个测试通过）：时长解析、嘴上答应检测、6 个工具的执行 / 参数检查 / 卡片按钮 / 撤销、聊天服务的工具往返和重新生成、三条验收 | T-P3-03、SPEC-AI-1/2、SC-5 |
| chat_tools/smoke_darwin.json、smoke_darwin_chat_tools*.png | 启动验证（Mac）14 项全过，其中 chat_tools 一项：假接口让模型调 add_task → 聊天里出结果卡片、库里有任务 → 点「撤销」删掉；再调一个压在已有阶段上的 add_event → 待确认卡片、库里还没有活动 → 点「确认调整」→ 活动写进库、阶段挪开；两张聊天卡片截图 | T-P3-03 |
| memory/spec_ai_3.json | SPEC-AI-3：本机假接口（真 `LlmClient`，假模型按对话编抽取结果）跑 `app/main/memcheck.ts` 的场景，假向量器和真 bge-small-zh 各一遍：3 件计划（P1–P3）都抽出来、跟进时刻在那天、没提前、按时、各问 1 次；删除全部记忆（4 条记忆、17 条聊天）后 0 次跟进、5 个请求里关键词 0 次命中；对照组（把删除换成什么都不做）命中 20 次。只有编号、日期、计数和对错 | SPEC-AI-3 |
| memory/embed_calibration.json | 合并阈值标定（真 bge-small-zh-v1.5，`tests/fixtures/memory/calibration.json` 里编的句子对）：同一件事 12 对余弦 0.814–0.962，阈值 0.85 合并 11 对；相近但不同的事 12 对 0.533–0.792、无关 6 对 0.25–0.388，0 对误并；检索 12 句查询前 1 / 前 5 命中都是 12/12；每句约 8 ms | SPEC-AI-3、T-P3-04 |
| memory/vitest_darwin.txt | 记忆五组测试的输出（`npm run evidence:memory`，38 个测试通过）：抽取解析、合并去重、检索打分、关心类时机；记忆服务（10 分钟、cursor、重试、向量退路与补算、检索进上下文、删除全部）；主动消息（问进度 / 风险进聊天并回写、上课不进、跟进只问一次、每小时一条、3 天跳过、睡觉不说、排队、断网模板）；人设切换；SPEC-AI-3 | T-P3-04/05/06、SPEC-AI-3 |
| memory/smoke_darwin.json、smoke_darwin*.png | 启动验证（Mac）15 项全过，其中 memory 一项：切到 Alice 老师说一句（请求里是老师的卡）、切回伊蕾娜 12 条记录还在、问候只出现一次、整理出记忆、设置 → 人物显示件数 → 删除全部记忆 → 记忆 0、聊天记录 0、聊天面板清空；老师对话、问候、设置 → 人物三张截图 | T-P3-04/05/06 |
| memory/real_run.json | SPEC-AI-3 真模型：12-02 用户在场，开发版 设置 → 人物 → 记忆测试（临时内存库 + 拨时钟，deepseek-flash 抽取和开口、真 bge-small-zh）：3 件计划都抽出来、跟进时间 12-09 / 12-11 / 12-14 20:00、按时各问 1 次；删除全部记忆后 0 次跟进、5 个请求和回复里关键词 0 次；0 次离线，25 秒。只有编号、日期、计数和对错 | SPEC-AI-3 |
| chat_tools/real_run.json | 12-02 真模型（deepseek-flash）跑话术集 45 句（开发版 设置 → 模型密钥 → 工具调用话术测试，用户在场；每句一个临时内存库，只记编号、工具名、计数、对错和耗时）：AI-1 30/30、闲聊误触发 0；SC-5 10/10 追问、0 条写库；AI-2 5/5 直接调了工具；0 次离线 | SPEC-AI-1、SC-5、AI-2 |
| desktop_window/windows_2026-12-04_probe.json | 桌面层实机验证第一轮（Win11 24H2 build 26100.9711，验证工具 `1-desktop-probe.bat`）：环境与 asar、嵌入前后窗口树、视频帧率、遮挡、两种鼠标转发、挡住不漏转发、Win+D、虚拟桌面；资源管理器重启时进程崩溃，之后的步骤停在 pending。路径已换成占位符，截图（有用户的桌面图标和文件名）不放进仓库 | ADR-008、SPEC-DS-1、T-P4-01/05 |
| desktop_window/windows_2026-12-04_performance.json | 第一轮正常启动时托盘「导出性能记录」：每秒播放状态、帧率、丢帧、CPU，含锁屏和模拟电池两段 | SPEC-DS-10、T-P4-08 |
| desktop_window/windows_2026-12-09_retest_probe.json、windows_2026-12-09_restart_timeline.txt | 复测：看门狗 + 补发 `0x052C` 后重启资源管理器，原进程崩溃、约 9 / 11 秒后新进程拉起并重新嵌入（`spawned: true`），用户看到正常；两次的进程号时间线 | ADR-008、T-P4-01 |
| desktop_window/vitest_darwin.txt | 桌面层测试的输出（`npm run evidence:desktop`）：布局判断、嵌入样式与校验、两棵真机窗口树、坐标与 cover 裁切、暂停优先级、鼠标转发状态机、假 Win32 嵌入流程、看门狗（视频协议 13 号挪到 player） | ADR-008、SPEC-0-2 |
| desktop_window/windows_2026-12-09_final_*.{txt,json,csv,log} | 最终验收（Win11 24H2，正常启动）：结论、桌面待办卡勾选后的库状态、F11 全屏与最大化的遮挡时间（`coverage_test`）、性能记录（每秒帧率 / CPU）、Windows 性能计数器 CPU / GPU 采样（代替任务管理器截图）、新建任务后桌面卡多久出现（`refresh_timeline`，修复前）、资源管理器重启的进程时间线和系统应用错误事件、主进程日志。路径换成 `<测试目录>`；截图有人物画面，不进公开仓库 | SPEC-DS-10、T-P4-05/08 |
| desktop_window/windows_2026-12-13_scale_*.{txt,json,log} | 显示缩放补测（100% → 125% → 100%）：结论、每一步的页面几何和页面收到的点击坐标（修复前：125% 时没换算、100% 时偏 7 px）、外层窗口与 Chromium 页面子窗口的范围（左右下各差 7 px）、主进程日志。路径换成 `<测试目录>`，截图不进仓库 | ADR-008、T-P4-01/05 |
| desktop_window/windows_2026-12-13_update3_*.{txt,json,log} | 修复后复测（更新包 3）：结论、主窗口新建任务后桌面卡多久出现（`todo_sync`，101–140 ms）、100% / 125% / 100% 每一步的页面几何和点击坐标与页面子窗口范围（`clicks`）、系统 DPI 变化、三个任务都完成的库状态、性能记录、主进程日志（`inset` 0,0,0,0）。路径换成 `<测试目录>`，截图不进仓库 | ADR-008、T-P4-01/05 |
| desktop_window/mac_2026-12-13_desktop.json | Mac 贴桌面模式实测（接电源，岛屿成品视频）：每 2 秒的视频状态（文件、进度、解码 / 丢帧）和帧率条，用户亲手悬停、勾选、答「写完了」的结果与应用日志摘要；截图有人物画面，不进仓库 | ADR-008、T-P4-05 |
| desktop_window/smoke_darwin.json、smoke_darwin.png | 启动验证（Mac）16 项全过，其中 desktop 一项以普通窗口模式打开桌面页，开着时在主进程新建任务、2 秒内必须出现在桌面卡上（实际约 0.1 秒，12-09 Windows 验收发现的问题），再用合成鼠标事件勾掉这一段、收到 `task_done` | T-P4-05 |
| player/vitest_darwin.txt | 播放器测试的输出（`npm run evidence:player`）：清单解析、片段图找路、SPEC-DS-9 各场景、换时段、空闲插入、教室、木屋一晚、帧换算、视频资源库与协议、PlayerService（冷启动、按 started 推进、窗口重建接着播、调试切场景）、验收的性能汇总 | SPEC-DS-9、SPEC-0-2 |
| player/fsm_scenarios.json、player/soak.json | 状态机纯逻辑：各场景的片段序列；1 万步随机事件 / 换时段长跑 0 错误（下一段从上一段终点开始、只用当前时段的片段、只在循环上换时段） | SPEC-DS-9、SPEC-DS-2 |
| player/acceptance_darwin.json | Mac 普通窗口模式、真视频、原速的自动验收（`npm run evidence:player -- --real`，不管电池）：15 步 15 过，每一段的片段名、开始时刻、上一段呈现帧数 / 等待 / 换段间隔，背景每圈的帧数和回绕间隔，每秒帧率汇总（背景中位 24 fps、292 秒丢 12 帧、CPU 中位 3.2%）。只有片段名和数字，没有画面 | SPEC-DS-2/3/9、T-P4-02/03/04 |
| player/smoke_darwin.json、smoke_darwin.png | 启动验证（Mac）17 项全过，其中 player 一项：桌面窗口播起来 → 2 倍速、强制早上 → 假 task_done → B3_cheer → A1_idle → 1000×800 窗口里人物层位置误差 0.01 px → 待办卡在视频上面（临时让视频接鼠标，卡片中心最上面是卡片自己）；截图是诊断页 | T-P4-02、SPEC-DS-6 |
| player/windows_20261213/acceptance_win32.json、perf_timeline_win32.json、main_win32.log | Windows 11 24H2 壁纸层、原速的自动验收（测试包 `4-player-acceptance.bat`，12-13）：15 步 15 过、294 秒、60 次换段 0 次等待、背景 35 圈 28 圈完整 192 帧、背景 / 人物中位 24 fps、CPU 中位 3.8%；性能时间线和主进程日志（路径换成占位符）。里面的 droppedTotal 26 是旧算法（当前几个 video 的计数加总，换 src 会清零），已改成按每个 video 的增量累计 | SPEC-DS-2/3/9、T-P4-02/03/04 |
| player/windows_20261213/gpu_videodecode.csv | 同一次验收时的 Windows 性能计数器：本应用 GPU 进程的 VideoDecode 引擎占用（23 次采样、最高 4%），说明用上了 GPU 视频解码 | T-P4-02 |
| player/windows_20261213/card_isolation.txt、card_click_scale.txt、todo_sync.json、复测报告.txt | 同一轮复测发现的桌面待办卡问题：视频的 z-index 盖住了卡片（看不见但点得到），只在页面临时给视频层加 `isolation: isolate` 后卡片和帧率恢复；100% / 125% / 回到 100% 三档真实鼠标点勾选框都生效、主窗口存任务后桌面 16–33 ms 出现；复测人写的报告。抽帧、带桌面图标的截图不进仓库 | T-P4-02、SPEC-DS-6 |
| player/windows_20261213_update5/ | 修了待办卡之后的 Windows 复查（更新包 5，12-13）：`card_scale/` 三档缩放（100% → 125% → 100%）的样式（视频层 z-index 0 + isolate，卡片 / 帧率 z-index 1）、布局、真实鼠标点击坐标与结果（三项都 done）；`card_during_transition.json` 夜→早过渡时 166 次卡片区域截图的校验值（全部相同）；`acceptance_win32.json` 等是同轮原速自动验收（15/15、293 秒、换段 P95 44.5 ms、0 次等待、CPU 中位 3.3%、丢帧计数单调）与 GPU VideoDecode 采样（43 次里 34 次非零、最高 6%）；日志路径换成占位符。截图和抽帧不进仓库 | T-P4-02、SPEC-DS-2/3/6/9 |
| day_flow/vitest_darwin.txt | 14 号测试的输出（`npm run evidence:dayflow`）：日程状态纯函数、场景串联（含 1 万步长跑）、DayFlowService、桌面纯逻辑（卡片的角、浮层位置）、头顶气泡、播放器（13 号的测试跟着改了两处行为）共 114 个 | SPEC-DS-9、T-P4-06/07 |
| day_flow/day_timeline.json | 一天的日程状态时间线（固定的课、块、作息）：睡觉 → 起床 → 空闲 → 上课（两节连起来）→ … → 学习 → 睡觉，每段起止分钟和原因 | T-P4-06 |
| day_flow/flow_scenarios.json、flow_soak.json | 场景串联：各路线（岛屿 ↔ 教室、学习、夜里截止风险进木屋、睡觉、起床、起床半路被叫去上课、撤销离开）的片段序列；1 万步随机日程 / 事件长跑 0 错误（只在空场后换场景、新场景都淡入、岛屿上片段首尾相接、不连着 4 段空场、60 步内到目标） | SPEC-DS-9、T-P4-06 |
| day_flow/fsm_scenarios.json、soak.json | 13 号状态机测试在 14 号改动后的结果（同 `player/`） | SPEC-DS-9 |
| day_flow/acceptance_darwin.json | Mac 普通窗口、真视频、原速自动验收（`npm run evidence:dayflow -- --real`）：13 号 15 步 + 14 号「一天」8 步 23/23，467 秒，98 次换段 0 次等待、每帧间隔中位 49.9 ms，背景 / 人物中位 24 fps；只有片段名、帧数、毫秒 | SPEC-DS-9、DS-2、DS-3、T-P4-06 |
| day_flow/smoke_darwin.json、smoke_darwin.png | 启动验证（Mac）18 项全过，新加 dayflow 一项：强制睡觉换晚安卡、卡片换到左下角、「整个写完了吗」和输入条在浮层窗口里、假聊天流的头顶气泡 | T-P4-07 |
| day_flow/windows_20261214/ | **Windows 11 壁纸层复测**（更新包 7，1920×1080，12-14）：`复测报告.txt`（结论与三个问题）；`player/` 自动验收 23/23（468 秒、98 次换段 0 次等待、每帧间隔中位 41.6 ms、背景 / 人物中位 24 fps、丢帧 19、VideoDecode 60 次采样 59 次非零）与性能记录、GPU 采样、日志；`interactions/` 100% / 125% 下真实鼠标勾选、「整个写完了吗」浮层、点伊蕾娜 / Alice 聊天、晚安卡与课表的页面文字和库状态；`scale/` 四个角、收起展开、缩放前后窗口范围。路径换成 `<测试目录>`；截图（有桌面图标、文件名和人物画面）、实播抽帧不进仓库。发现的三个问题已修：「还有剩余」只能填 5 的倍数加 1（`step=5` → 1）、晚安卡用旧课表（课表类重排时推 `changed: ['timetable']`，进晚安模式重读，没设学期 / 没读到时单独说）、输入条盖住回复（回复显示在输入条里，开着时头顶不弹） | SPEC-DS-9、T-P4-06/07 |
| day_flow/windows_20261215/ | **Windows 11 壁纸层复查**（更新包 8，12-15）：`复测报告.txt`；上一轮三个问题都通过——「还有剩余」20 / 30 分钟在 100% / 125% 都能交（`interactions/100A`、`100B`、`125C`、`125` 开头）、改课名后晚安卡不重载就更新（`course-before/after`、`sleep-first/second`）、回复显示在输入条里；`player/` 自动验收 23/23（469 秒、98 次换段 0 次等待、中位 24 fps）、丢帧与场景切换对照 `丢帧与场景切换.csv`；`scale/` 缩放前后窗口范围、四个角；`建议修复.css` 是测试者对气泡的建议。路径换成 `<测试目录>`，截图和实播抽帧不进仓库。同轮发现的三个小问题已修：减弱动态效果时说完的气泡马上透明（淡出动画只在没开时用，smoke 加了检查）、窄卡片上名字被挤成一个字（两张卡按容器宽度换成两行排）、减弱动态效果时每次换场景多算 12 帧丢帧（Mac 上加临时记录查明是旧背景被盖住还在播，改成这时直接切、旧的马上停） | SPEC-DS-9、T-P4-06/07 |
| day_flow/windows_20261215_update9/ | **Windows 11 壁纸层复查**（更新包 9，12-15，系统关着动画效果）：`复测报告.txt`；三个小问题都通过——向伊蕾娜 / Alice 说完按 Esc，头顶气泡发送后约 0.9 秒出现、约 8.1 秒消失（`interactions/*-timing*.json`），右上窄卡片课名、六字任务名完整，教室 / 节次、「第几段 / 共几段」在下一行（`scale/*-layout.json`），自动验收 23/23（469 秒、98 次换段 0 次等待、中位 24 fps），丢帧增量 105 → 2、8 次换场景后 2 秒内都是 0（`player/换场景对照.csv`）；缩放 100% → 125% → 100% 窗口都铺满、两档能收起展开，四次「还有剩余」20 / 30 分钟、一次「写完了」库里都对，任务同步到桌面 18–24 ms。测试者用系统模拟点击没打开确认框（悬停都命中，应用内模拟点击可以）——这一轮没改转发代码，12-14 真实鼠标已通过，记为测试工具没验证到。路径换成 `<测试目录>`，截图和实播抽帧不进仓库 | SPEC-DS-9、T-P4-06/07 |
| home_video_quit/ | **首页视频不动、退一次退不掉**：修之前和修之后的实测（12-22，Mac，Windows 没跑）。`README.md` 有对照表和量法；`home_darwin_before.json` / `home_darwin.json` 首页两个视频的速度、帧率、跳转次数、相差帧数（5 圈、换时段、藏 20 秒再回来）；`quit_darwin_before.json` / `quit_darwin.json` 三种识别服务状态 × 三种退出方式各几秒退出；`smoke_darwin.json` 启动验证 20 项全过，新加 home 一项；`vitest_darwin.txt` 新加的 16 个测试 | T-P1-00、T-P4-02 |
| release/windows_20261218_online/ | **Windows 11 联网验收**（更新包 1005，12-18，安装版、临时数据）：DeepSeek 真实聊天（首字 615 ms）、主模型密钥无效时 qwen-plus 接替并提示、AI 核验关着时本地导入 0 个请求、同意后「用 AI 识别」只发 1 次请求 1 张合成图且五个字段全对；抓包分析结果和逐条请求摘要（没有查询串、请求体）。启动时 Chromium 下载英文拼写字典（GET、0 字节上传、无用户数据），用户 12-18 定单列、不算不通过。截图有聊天头像，不进仓库 | SPEC-0-3、SPEC-AI-5、SPEC-TT-7 |
| release/windows_20261221_onsite/ | **Windows 11 实机验收**（15 号安装版的 win-unpacked，12-18、12-21，壁纸层、真实鼠标）：完整演示——识别并保存 26 门课、新建作业、桌面卡上勾选并确认写完、人物 B3 欢呼；锁屏与普通全屏窗口都停到 0 fps、约 2 秒恢复；资源管理器重启时主进程崩溃（`0xc000041d`）、看门狗 16.1 秒后恢复（与 ADR-008 当时的结论一致；同日下午修好，见下面 `windows_20261221_explorer_fix/`）。测试者的结论、演示与应用日志、性能记录、帧率采样、崩溃事件；桌面卡上的课程名、教室换成占位，录像和截图不进仓库 | SPEC-DL-2、SPEC-DS-10、ADR-008 |
| release/windows_20261221_offline/ | **Windows 真断网**（12-21，拔网线）：课程表、待办页和桌面卡勾选照常，聊天两家各 10 秒超时后离线回复，断网时导出验收记录，联网后数据都在；网线状态时间线、每一步结果、模型调用日志。截图不进仓库 | SPEC-0-4 |
| release/windows_20261221_explorer_fix/ | **资源管理器重启崩溃的修复与复测**（12-21）：修复前隔离桌面复现 `0xc000041d` 与消息跟踪（只有 `WM_NCDESTROY`）；修复后隔离桌面 6 轮都恢复（最慢 4.75 秒），真实桌面重启资源管理器进程不崩、4.15 秒重新嵌入、桌面卡勾选与欢呼正常 | ADR-008、T-P4-01 |
| release/windows_20261216_install/ | **Windows 安装包**（更新包 1754，12-16）：识别服务与安装包打包、类型检查、Vitest 退出码；未签名 NSIS 安装包的大小与 SHA-256；装到自选目录（快捷方式、卸载项、与打包目录逐字节一致）；装好的程序启动检查 19/19；打包的识别服务自检与 Mac 一致；系统通知（AppUserModelID）；卸载干净。安装包本身不进仓库 | SPEC-DL-1、SPEC-0-2 |
| release/验收总表.md | **SPEC 逐条汇总**（15 号收尾）：每条的状态、证据位置、怎么复现；38 条全部通过（SPEC-DL-3 项目报告 12-22 写完）；规约中途的调整汇总在 `docs/03_ADR/ADR-011_验收范围调整.md` | SPEC-0-1、SPEC-DL-3 |
| security/check_darwin.json | **页面安全检查**（`npm run build && node scripts/security-check.mjs`，Mac，12-22）：把攻击脚本直接放进主窗口和桌面窗口的页面里运行，拿一个没有防护的空白窗口当对照，**22 项，拦下 20 项**（外来脚本、连外部网站、开新窗口、把链接交给系统浏览器、调用 Node.js、没登记的通道、读本机其他文件、换到别的网页、SQL、明文模型地址、把模型地址改到别的服务器、回复里的 HTML），对照窗口能试的 17 项都得手。**没拦下的 2 项是已知的**（文件里的 `knownGaps`）：WebRTC 和 DNS 预解析不归内容安全策略管，页面里的脚本能用它们往外发数据，还没处理。`check_darwin_before.json` 是第一次改代码前的结果（当时 18 项）：拦下 15 项，没拦下的 3 项是同一个原因——页面用 `file://` 打开，脚本能读本机其他文件、运行本机其他脚本、换到本机其他网页；改法在 `app/main/own-page.ts`（页面只能直接读页面目录里的文件，也不能换成别的网页）。`check_darwin_before2.json` 是第二次改代码前的结果（当时 20 项）：拦下 18 项，没拦下的 2 项是网页链接会交给系统浏览器、改模型地址不用确认也不用重填密钥；改法在 `app/main/index.ts`（不开新窗口）和 `app/main/llm/keys.ts`、`models.ts`（密钥跟着地址走，换服务器要在系统对话框里确认）。只有项目名和结果，没有本机路径。**只在 Mac 上做过，12-21 打的 Windows 安装包还没有这些修改** | 项目报告 3.4 节 |
