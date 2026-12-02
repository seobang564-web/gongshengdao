# 共生岛 · 功能开发说明

> 给做**功能开发**（课表、排程、聊天、桌面播放器）的对话看。美术（建模、动画、渲染）另有交接文档 `docs/04_Harness/交接文档_claude.md`，两边讲的不一样时，**功能开发以本文为准**。
> 更新：2026-12-02（8 号分支 `feat/timetable-import`：课表导入）。

## 1. 先读什么
| 要做的事 | 读 |
|---|---|
| 开一个新分支 | `docs/05_Global_Plan_Tasks/功能分支.md`：15 个分支各做什么、验收、依赖、顺序 |
| 判断做完没有 | `docs/02_规约/验收规约.md`（SPEC 编号）；任务状态在 `docs/05_Global_Plan_Tasks/Tasks.md` |
| 接播放器、状态机 | `docs/04_Harness/播放器接入说明.md`、`木屋室内接入说明.md` |
| 课表导入、接 AI 核验 | `docs/04_Harness/课表导入说明.md`、`docs/03_ADR/ADR-010_课表识别引擎.md` |
| 桌面窗口 | `docs/03_ADR/ADR-008_桌面层窗口.md` |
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
npm run smoke       # 构建后真的启动一遍，检查窗口 / 数据库 / Python 互通 / 课表 / 调课 / 排程 / 待办 / 重排 / 提醒 / 课表导入 / 事件 / 日志
npm run evidence:timetable   # 课表测试 + 逐条结果写进 evidence/timetable_core/
npm run evidence:override    # 调课测试 + SPEC-TM-3 逐步结果写进 evidence/course_override/
npm run evidence:scheduler   # 排程测试 + SPEC-SC-1 对拍、固定用例、200 组统计写进 evidence/scheduler/
npm run evidence:todo        # 待办测试 + 全流程记录、SPEC-0-4 断网结果写进 evidence/todo/
npm run evidence:reschedule  # 重排确认测试 + SPEC-SC-6 逐步结果写进 evidence/reschedule_confirm/
npm run evidence:reminders   # 提醒测试 + 各场景时间线写进 evidence/reminders/
npm run evidence:import      # 课表导入测试 + 合成集 / 真实集准确率、SPEC-TT-5/6 写进 evidence/timetable_import/（要 .venv）
node scripts/reminder-demo.mjs  # 手动演示：临时数据启动应用，马上弹截止风险系统通知（先 npm run build）
```
- `npm run smoke` 默认把结果写进 `evidence/app_scaffold/`；设 `GSD_SMOKE_OUT=evidence/<目录>` 改地方，`GSD_SMOKE_SHOTS=/,/timetable,/settings/term` 另外截这些页。
- Node 24；Python 3.9 以上。识别服务的骨架只用标准库；**课表识别要仓库主目录的 `.venv`**（`python3 -m venv .venv && .venv/bin/pip install -r services/ocr/requirements.txt`，约 300 MB，worktree 共用主目录这一份）。没装时服务照样起来，只有导入报「缺依赖」，`npm test` 里真识别的那组测试跳过。
- 环境变量：`GSD_PYTHON` 指定 Python 解释器（不设就按 `app/main/ocr-python.ts`：本目录 `.venv` → worktree 主目录 `.venv` → 系统 python3）；`GSD_IMPORT_DATASET` 指定真实课表测试集（默认 `~/Desktop/共生岛/课表测试集`）；`GSD_USER_DATA` 指定数据目录（数据库和日志），调试时用它避开正式数据。

## 4. 目录
```
app/main/        主进程。index.ts 入口；db/ 数据库与迁移；log/ 日志；events.ts 事件总线；
                 ocr-bridge.ts 识别服务的桥；ipc.ts IPC 通道；smoke.ts 启动验证；todo.ts 待办（改库 + 重排）；
                 reschedule.ts 重排确认（出方案不写库，确认才写）；reminders.ts 提醒调度（每 30 秒按现在的状态算到点的）；
                 timetable-import.ts 课表导入（会话、临时目录、AI 核验接口）；ocr-python.ts 开发时用哪个 Python
app/preload/     只暴露 window.gsd（invoke / onEvent / onNavigate）
app/renderer/    Vue 3 页面，一个主窗口：左边栏（我的岛屿 / 今日待办 / 课程表 / 设置）｜中间的页面｜右边的聊天
                 src/pages.ts 页面表；src/pages/ 大栏目的页；src/settings/ 设置里的分页；
                 src/components/ 标志、图标、小枝、草丛、聊天面板、待办卡、任务表单、临时活动表单、重排确认卡片、提醒条；src/sample.ts 示例聊天（9 号接上后删掉）
                 src/timetable.ts、src/todo.ts、src/reschedule.ts、src/reminders.ts 页面这头的课表 / 待办 / 重排确认 / 提醒状态
                 public/local/ 只放本机的素材（头像），不进仓库
app/shared/      主进程、页面、测试共用：events.ts 事件，ipc.ts 通道和类型；
                 timetable/ 课表的纯逻辑（周次位图、教学周、节次、按天查课、调课叠加与检查、录入检查）
                 schedule/ 排程的纯逻辑（空闲时段、三轮排程、截止风险、独立校验器、录入检查）
                 todo/ 待办的纯逻辑（一段的状态、截止标注、待办卡拼装、任务列表汇总）
                 reschedule/ 重排确认的纯逻辑（改动的种类、方案对比、三行卡片文案）
                 reminders/ 提醒的纯逻辑（到点判断、截止风险档位与间隔、睡觉时段、暂停时刻、设置检查、固定模板）
                 timetable-import/ 课表导入的纯逻辑（表头、字段解析、坐标聚类、标黄、AI 核验对比、合并、准确率）
services/ocr/    Python 识别服务。rpc.py 通信层；main.py 登记方法；timetable/ 课表识别（预处理、切格、OCR 引擎）；
                 tools/make_synthetic.py 合成课表；tests/ Python 单元测试；requirements.txt 锁死的依赖
tests/           Vitest；fixtures/ 放测试数据和假服务
scripts/         开发辅助脚本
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
- 只通过 `app/main/db/` 的 `Db` 接口访问，别处不直接 `import 'node:sqlite'`。
- 加表、改表：在 `app/main/db/migrations/` 加一个新编号的 `.sql`（`002_xxx.sql`…）。**已经合并进 main 的迁移文件不能再改**；两个分支同时加了同一个编号，后合并的那个改号。
- 迁移文件里不写 `BEGIN` / `COMMIT`；新表都加 `STRICT`。
- 模型密钥不进 `settings` 表（9 号分支用 safeStorage）。

### 日志
- 用 `createLogger({ dir, name })`，`name` 只用 `main` / `ocr` / `llm` 三个（日志规范第 4 节）。
- 写法 `log.info('模块', '发生了什么', { 字段 })`。密钥、聊天内容、课表图片不能进日志：记录器会把名字像 key / token / secret / password 的字符串打码，把 `content` / `messages` / `prompt` / `text` / `reply` / `image` 只记成长度——但别依赖它兜底，**不该记的东西就不要传进去**，尤其不要拼进消息文字里。

### IPC
- 页面里没有 Node。要让页面调主进程：在 `app/shared/ipc.ts` 的 `IpcInvokeMap` 和 `IPC_CHANNELS` 各加一行，再到 `app/main/ipc.ts` 注册处理函数。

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
- 改了调课以后页面调 `reloadTimetable()`；调课页每次打开都重读。10 号在主进程里加调课时，页面还不会自己刷新，到时候要发个通知。
- 页面这头的课表状态在 `app/renderer/src/timetable.ts`：改了课、学期、节次以后调 `reloadTimetable()`，自己查某一天的组件看 `timetableVersion` 重查。

### 排程（4 号分支定的）
- 表（迁移 004）：`task`（三类任务）、`routine`（作息固定项，默认是开题 4.3 的四项）、`schedule_block`（排程块）、`daily_reduction`（已同意的每日必做减量）。作息窗口和缓冲在 settings 的 `schedule.config`（`getScheduleConfig` / `setScheduleConfig`），默认值见 `DEFAULT_SCHEDULE_CONFIG`。
- 排程块存「日期 + 当天第几分钟」（`start_min` / `end_min`，0–1440），不存钟点、不存时间戳；`planned` 过了结束时间就是「等待反馈」，不单独存。
- 算法是 `@shared/schedule` 的 `planSchedule(input)` 纯函数：「现在」（`Now` = 日期 + 分钟）和每天的课程都由调用方传入，函数里没有 `Date`、随机数。要哪几天的课问 `planHorizon`。改算法后跑 `npm run evidence:scheduler`，200 组随机测试和固定用例都要过。
- 三轮顺序是截止优先：作业（按截止从早到晚）→ 每日必做 → 可调整活动（只排今天）。只排当前时刻之后：已勾选的和已开始的块不动，其余还没开始的 `planned` 块每次重排重新算——排出来时间没变的保留原 id，挪了的删掉、新的插入（5 号改的）。块的 id 只增不复用（迁移 005），旧 id 只会「找不到」，不会指到别的段。会往后排到最晚的作业截止日（最多 14 天），未来几天的块也写库。
- 写库只走 `app/main/db/schedule.ts`：`saveTask` / `saveRoutine` 不自动重排，存完调 `replan(db, toNow(new Date()))`。会挪动已有安排的改动不要直接 `replan`，走 6 号的 `RescheduleService`。
- 放不下的不丢：`unplaced`（原因 `no_room` / `no_contiguous` / `overdue`）；每日必做放不下给 `suggestions`（减量建议，不生效，同意后 `setReduction`）。截止风险看 `risks`：`shortfall`（按这次排程截止前还差多少，> 0 就是风险，`deadline_risk` 事件的 `shortfallMinutes` 用它）、`gap`（开题 4.8 的公式，提醒文案用）。
- 勾选一段由 5 号做（见下一节）。剩余耗时 = 还没勾的部分；过了时间没勾的块算「已安排」（不重复排、也不自动顺延）。
- 要判断一个排程结果对不对，用 `checkPlan(input, result)`（独立的逐分钟校验器），别再写一套。

### 今日待办（5 号分支定的）
- 录入、修改、删除、勾选、作息设置一律走主进程的 `TodoService`（`app/main/todo.ts`）：每个改动都是「一个事务里改库 + `replan`」，事务提交后再发事件。别的分支（10 号聊天工具、14 号桌面卡片）要改任务也调它，别直接 `saveTask` 再自己 `replan`。
- 页面走 `todo:*`（`today` / `tasks` / `saveTask` / `deleteTask` / `check` / `uncheck` / `skip` / `finish`）和 `schedule:*`（`get` / `setConfig` / `saveRoutine` / `deleteRoutine`）；页面这头的状态在 `app/renderer/src/todo.ts`，操作完调 `reloadTodo()`。
- 勾选（`check`）：块改 `done`；作业 / 可调整活动的 `remaining_min` 扣掉这段（每日必做不扣，按天算）；**每勾一段发一次 `task_done`**（`source: 'card'`，人物欢呼 / 木屋 B6）。剩余扣到 0 → 返回 `askFinished`，页面弹「整个写完了吗」。撤销勾选（`uncheck`）把分钟加回来，不发事件。
- 「整个写完了吗」（`finish`）：写完了 → 任务 `done`、还没勾的段删掉；剩余没扣完就说写完了（任务列表的「标记完成」）也算完成一项，发一次 `task_done`；扣到 0 那次已经发过，不重复。还有剩余 N 分钟 → `remaining_min = N`，回到排程队列。没回答的任务停在「待确认」（= active、非每日必做、剩余 0，不单独存），卡片和任务列表里都能再答。
- 等待反馈（过了结束时间没勾）由 `blockState()` 按时间推出来；「没做」（`skip`）删掉这段，分钟回队列。系统不会自己认定做完、不会顺延。
- 放不下、减量建议、截止风险不进库：`TodoService` 记最近一次排程结果（启动时、跨天时、每次改动都重排一次）。减量要走 6 号的确认卡片（`reduce_daily` 方案），确认了才写 `daily_reduction`（`TodoService.acceptReduction` 只留给测试）。
- 课表、学期、节次（批量设置）改了以后，`ipc.ts` 里直接 `todo.replan()`；调课走 6 号的方案 → 确认。
- 首页「今日安排」、待办卡都读 `todo:today`；以后桌面右上角的待办卡（14 号）直接用 `components/TodoCard.vue`。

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
- 睡觉时段 = 作息里「几点以后不再安排」→「几点开始安排」（用户 12-02 定的，不单独设）：上课 / 阶段 / 问进度只记 `quiet = 1`，不发事件、不弹；截止风险顺延到起床只发一次。桌面的「晚安模式」由 14 号做。
- 系统通知只有截止风险发（Electron `Notification`，点了打开今日待办，走 `NAVIGATE_CHANNEL` / `window.gsd.onNavigate`），其余只在应用内显示。设置在 settings 表 `reminders.config`（`validateReminderConfig` / `normalizeReminderConfig`），页面是设置 → 提醒（含「试发一条系统通知」）。
- 文案：`ReminderWriter.compose(草稿)`，现在是固定模板 `templateWriter`；11 号换成模型生成时调 `ReminderService.setWriter`（模型是异步的，可以先发模板、生成好再改写库里的 body）。草稿只有结构化数据（`ReminderDraft`）。
- 页面：`components/ReminderBar.vue`（今日待办页、首页）、左边栏「今日待办」上的个数，状态在 `src/reminders.ts`；IPC `reminders:list / ack / snooze / getSettings / setConfig / testNotify`。`list()` 只给还有意义的：上课 / 阶段开始的过了开始 30 分钟消失，问进度的块勾了 / 没做了就消失，风险每个作业只留最新一条、风险解除就消失。
- 日志只记种类、id、是否 quiet、是否发了通知，不记课程名、任务名和提醒的话。

### 课表导入（8 号分支定的）
- 分工：**Python 只管「图 → 格子和文字」**（`timetable.recognize`，坐标都在校正后的 `normalized.jpg` 上），**文字是什么意思全在 TS**（`@shared/timetable-import`：表头、字段、聚类、标黄、合并，纯函数）。周次只用 `parseWeeks`，Python 里不写第二套。
- OCR 引擎只在 `services/ocr/timetable/engine.py` 出现（RapidOCR，ADR-010）；依赖第一次识别时才 import。确定性：固定线程、置信度 4 位小数，同一张图两次结果逐字节一致——改识别后跑 `npm run evidence:import` 看 `determinism.json`。
- 主进程 `ImportService`（`app/main/timetable-import.ts`）：一次导入一个会话，临时目录 `userData/import/<id>/`，保存 / 取消 / 1 小时过期 / 启动时删掉；**原图和识别结果都不留**。识别失败不抛错，返回 `{ ok: false, code }`（`deps_missing` / `service_down` / `bad_image` / `failed`）。
- 标黄规则在 `review.ts`（置信度 < 0.85、周次解析失败、同时段周次重叠，加重复、AI 不一致、只有一边认出、不合法）；「确认无误」记内容签名，改了就作废；有没解除的就不能保存。页面和测试用同一个 `reviewState`。
- 保存：`applyImport(db, CourseInput[], 'replace' | 'append')` 一个事务；替换时按课程名对上的课、星期 + 节次相同的时段保留原 id（调课记录还在），其余删掉（调课跟着删，确认框写条数）。保存后 `todo.replan()`。
- AI 核验（用户 12-02 定：本地为主 → AI 核验 → 用户定）：设置 `import.config` 的 `aiCheck` 默认关，打开必须带 `aiConsentAt`（主进程也查）；9 号实现 `ImportService.setVlm(fn)`，按 `vlm.ts` 的 `VLM_PROMPT` / `parseVlmJson` 固定格式。没接上 / 失败时只用本地结果。
- 日志只记方法、格数、条数、耗时，不记识别出来的字和图片。
- 测试夹具 `tests/fixtures/timetable-import/`：4 张合成课表图（程序画的，没有真实信息）+ 真值 + 录好的识别结果（`*.rec.json`）；识别服务的输出变了就重录（`课表导入说明.md` 第 7 节）。真实课表和标注放仓库外，不进 Git。

### 识别服务
- 协议是标准输入输出上的 JSON Lines，见 `services/ocr/rpc.py` 开头。加方法：在 Python 里 `@method("名字")`，主进程用 `ocr.request('名字', 参数)`。
- 标准输出只走协议，Python 里的 `print` 和第三方库的输出都会进日志，不会搞乱协议。
- 识别服务起不来不能影响课表和待办（SPEC-0-4）。

### 测试
- 逻辑写在**不引用 `electron`** 的模块里（像 `db/`、`log/`、`events.ts`、`ocr-bridge.ts` 那样，路径和依赖从参数传进来），这样 Vitest 能直接测。只有 `index.ts`、`ipc.ts`、`smoke.ts` 这类接线的文件引用 `electron`。
- 要测时间相关的逻辑，把「现在几点」做成参数（见 `createLogger` 的 `now`），不要在逻辑里直接 `new Date()`。排程、解析必须是确定性的（SPEC-0-2）。
- 有验收标准的流程要留下机器可读的结果（JSON）或检查图，放 `evidence/`（观测性约定）。

### 界面
- **美术按用户给的设计稿来，不要改**：米白纸 + 草绿（浅色）、墨绿（深色）两套，只能在浅色 / 深色 / 跟随系统之间切换，不做换色、不做玻璃效果。尺寸是设计稿 1586×992 缩到 1280×800 取的。
- 颜色只用 `app/renderer/src/styles.css` 里的变量（`light-dark(浅, 深)`），组件里不直接写颜色值。
- 现成的样式：`.page` / `.page-head` / `.page-title`（小枝 + 标题 + 副标题）、`.section-head`、`.card`、`.btn`（描边）和 `.btn.leaf`（草绿底）、`.rise`（进场上浮）。图标用 `<AppIcon name="…">`，加图标在 `components/AppIcon.vue` 的表里加一项。
- 大栏目都已经有自己的页了（今日待办 `pages/TodoPage.vue`，`/todo` 和 `/todo/tasks` 两个标签）；设置里的分页做到时改 `src/pages.ts` 里对应那一项的 `component`。
- 首页今日安排里的课和任务都是真的（2、5 号分支）；聊天记录还是 `src/sample.ts` 里的示例数据，9 号分支接聊天（`components/ChatPanel.vue` 里的 `send()`）；岛屿画面现在是一张夜景静帧，13 号分支换成视频。
- 今日课程卡是 `components/TodayCourses.vue`（14 号分支的桌面卡片可以直接用）。
- 头像图片放 `app/renderer/public/local/avatar.png`（不进仓库，人物形象有版权）；没有这个文件时显示魔女帽剪影。
- 动画都要在系统开了「减弱动态效果」时停掉（`styles.css` 末尾统一处理了，新加的动画用 `animation` / `transition` 写就会被覆盖到）。

## 6. 现在的状态
| 分支 | 状态 |
|---|---|
| 1 `feat/app-scaffold` | Mac 上完成：65 个测试通过，`npm run smoke` 5 项全过（`evidence/app_scaffold/`）；主窗口界面按设计稿做好（今日安排、聊天是示例数据）。**Windows 上还没跑过** |
| 2 `feat/timetable-core` | Mac 上完成：迁移 002（term、period_config、course、course_slot）；周次 45/45、教学周 30/30、节次 3 组全对（`evidence/timetable_core/`）；课程表周视图、手动录入、今日课程卡、学期与节次设置页；210 个测试通过，`npm run smoke` 6 项全过。**Windows 上还没跑过** |
| 3 `feat/course-override` | Mac 上完成：迁移 003（course_override）；四种调课按天叠加、可单独撤销；设置 → 调课页，周视图和今日课程卡标出调课；SPEC-TM-3 9/9（`evidence/course_override/`）；255 个测试通过，`npm run smoke` 7 项全过。**Windows 上还没跑过** |
| 4 `feat/scheduler` | Mac 上完成：迁移 004（task、routine、schedule_block、daily_reduction）；空闲时段、三轮排程（截止优先）、截止风险都是纯函数（`app/shared/schedule/`），`replan` 写库；SPEC-SC-1 对拍一致，200 组随机 0 重叠 / 0 差异 / 分段 0 违反 / 排不完 79/79 有风险提示（`evidence/scheduler/`）；506 个测试通过，`npm run smoke` 8 项全过。不带界面（5 号接）。**Windows 上还没跑过** |
| 5 `feat/todo` | Mac 上完成：今日待办页（待办卡、全部任务）、录入表单、「整个写完了吗」、设置 → 作息、首页今日安排接真数据；`TodoService` 改库 + 重排、勾选扣时、每段发 `task_done`、等待反馈 / 没做 / 撤销、同意减量、跨天重排；迁移 005（块 id 只增不复用），replan 保留没挪动的块的 id；583 个测试通过（待办 77 个，含 SPEC-0-4 断网），`npm run smoke` 9 项全过（`evidence/todo/`）。**Windows 上还没跑过；关掉 Wi-Fi 的人工断网演示留到 15 号** |
| 6 `feat/reschedule-confirm` | Mac 上完成：迁移 006（event 表、schedule_block.pinned）；`RescheduleService` 出方案不写库（`db.peek`）、确认才写、暂不调整钉住、放弃、方案过时 / 过期；临时活动、调课增删、每日必做减量、标红的段重新安排都走三行确认卡片；待办卡显示临时活动、冲突段标红；SPEC-SC-6 三个场景（含开题 4.6 班会固定用例）+ 调课 2 个 + 减量 3 个用例；619 个测试通过，`npm run smoke` 10 项全过（`evidence/reschedule_confirm/`）。**Windows 上还没跑过** |
| 7 `feat/reminders` | Mac 上完成：迁移 007（reminder、risk_alert）；`ReminderService` 每 30 秒 / 启动 / 唤醒按现在的状态算到点的提醒（纯函数 `dueReminders`）：上课前、阶段开始前、超时问进度（每段一次）、截止风险动态间隔与最短间隔、知道了不解除、暂停到今晚 / 明早、睡觉时段只记不弹、重启 / 唤醒不补发；截止风险同时发系统通知；事件 `reminder` / `deadline_risk` 补了 `reminderId` 等字段；提醒条、左边栏个数、设置 → 提醒；669 个测试通过，`npm run smoke` 11 项全过（`evidence/reminders/`）；系统通知的手动截图没拿到：开发版（没签名的 Electron）没有出现在 macOS 的通知列表里，主进程日志里是 `notified: true`；截图留到 15 号打包出安装包后补。**Windows 上还没跑过（Windows 的系统通知要设 AppUserModelID，15 号打包时做）** |
| 8 `feat/timetable-import` | Mac 上完成：识别服务（OpenCV 切格、透视校正、RapidOCR，依赖在 `.venv`）、字段解析、坐标聚类、核对页（三类标黄 + AI 核验不一致）、替换 / 追加保存、设置 → 课表导入（AI 核验开关与同意）；合成课表 24 张字段级准确率 96.9%（有线 + 拍照 97.4%），两次识别一致；SPEC-TT-5 ✅、TT-6 合成 100%；`npm test` 全过（真识别一组要 `.venv`），`npm run smoke` 12 项全过（`evidence/timetable_import/`）。**真实 12 张课表待用户提供后补 SPEC-TT-1/2/4；AI 核验的真实调用在 9 号；Windows 上还没跑过（PyInstaller 打包在 15 号）** |
| 9–15 | 未开始（2026-12-02 把原来的 8–15 号合并成 8 个分支，见 `功能分支.md`；代码注释里的旧编号按该文第 7 节换算） |
