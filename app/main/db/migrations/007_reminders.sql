-- 007 提醒（7 号分支，开题报告 4.7、4.8、5.7）
-- 时刻都是毫秒时间戳（和事件一样）。提醒的设置存在 settings 表的 reminders.config 里。

-- 发过（或睡觉时段只记下）的每一条提醒：去重、提醒列表、「知道了」都靠它。
-- 去重键：class:日期:s时段id或o调课id:开始分钟 / block_start:块id / progress:块id / risk:任务id:时刻 / overdue:任务id:截止
-- 跨天时删掉 14 天以前的。
CREATE TABLE reminder (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,   -- 只增不复用：事件里带它，页面 / 桌面按它点「知道了」
  dedup_key TEXT NOT NULL UNIQUE,
  kind      TEXT NOT NULL CHECK (kind IN ('class_start', 'block_start', 'progress_check', 'deadline_risk', 'deadline_overdue')),
  ref_kind  TEXT NOT NULL CHECK (ref_kind IN ('course_slot', 'course_override', 'schedule_block', 'task')),
  ref_id    INTEGER NOT NULL CHECK (ref_id > 0),
  at        INTEGER NOT NULL,     -- 被提醒的那件事的时刻：开始（问进度是结束，风险是截止）
  due_at    INTEGER NOT NULL,     -- 按规则该发的时刻
  fired_at  INTEGER NOT NULL,     -- 实际发（或记下）的时刻
  quiet     INTEGER NOT NULL DEFAULT 0 CHECK (quiet IN (0, 1)),  -- 1 = 睡觉时段，只记下、没弹
  title     TEXT NOT NULL,        -- 课程名 / 任务名
  body      TEXT NOT NULL,        -- 提醒的话（现在是固定模板，16 号换成模型生成）
  acked_at  INTEGER               -- 点了「知道了」
) STRICT;

CREATE INDEX reminder_by_fired ON reminder (fired_at);

-- 每个有截止风险的作业：上次提醒的时刻、暂停到几点。作业删了跟着删。
CREATE TABLE risk_alert (
  task_id      INTEGER PRIMARY KEY REFERENCES task (id) ON DELETE CASCADE,
  last_at      INTEGER,
  snooze_until INTEGER
) STRICT;
