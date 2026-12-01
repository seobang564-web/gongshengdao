-- 004 排程：任务、作息固定项、排程块、每日必做减量（开题报告 4.1–4.4、4.8，4 号分支）
-- 日期 'YYYY-MM-DD'、钟点 'HH:MM' 是当地日历上的那一天 / 那个钟点（同 002）。
-- 排程块的起止存「当天第几分钟」（0–1440），这样一天的最后一刻可以写成 1440，不用造 '24:00'。
-- 作息窗口和缓冲时长（起床、不再安排的时刻、课前课后路程……）存在 settings 表的 schedule.config 里。

-- 任务：课程作业 homework（有截止）/ 每日必做 daily（每天做多少分钟）/ 可调整活动 flexible（有空就做）
CREATE TABLE task (
  id            INTEGER PRIMARY KEY,
  title         TEXT NOT NULL CHECK (length(trim(title)) > 0),
  kind          TEXT NOT NULL CHECK (kind IN ('homework', 'daily', 'flexible')),
  deadline_date TEXT CHECK (deadline_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  deadline_time TEXT CHECK (deadline_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  estimate_min  INTEGER NOT NULL CHECK (estimate_min BETWEEN 1 AND 6000),   -- 预计耗时；每日必做 = 每天多少分钟
  remaining_min INTEGER NOT NULL CHECK (remaining_min BETWEEN 0 AND 6000),  -- 剩余耗时（勾选时扣）；每日必做不用它，按当天勾掉的块算
  splittable    INTEGER NOT NULL CHECK (splittable IN (0, 1)),
  min_seg       INTEGER NOT NULL DEFAULT 30 CHECK (min_seg BETWEEN 5 AND 600),
  max_seg       INTEGER NOT NULL DEFAULT 60 CHECK (max_seg BETWEEN 5 AND 600),
  preferred     TEXT CHECK (preferred IN ('morning', 'afternoon', 'evening')),  -- 每日必做的偏好时段
  weekdays      INTEGER NOT NULL DEFAULT 127 CHECK (weekdays BETWEEN 1 AND 127), -- 每日必做哪几天做：位 0 = 星期一 … 位 6 = 星期日
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'archived')),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  CHECK (max_seg >= min_seg),
  -- 作业必须有截止（日期和钟点都有），其他两类不能有
  CHECK ((kind = 'homework') = (deadline_date IS NOT NULL AND deadline_time IS NOT NULL)),
  CHECK ((deadline_date IS NULL) = (deadline_time IS NULL))
) STRICT;

CREATE INDEX task_by_status ON task (status);

-- 作息固定项：早饭、午休、晚饭这类每天固定占用的时间
CREATE TABLE routine (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL CHECK (length(trim(name)) > 0),
  start_time   TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time     TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time > start_time),
  weekdays     INTEGER NOT NULL DEFAULT 127 CHECK (weekdays BETWEEN 1 AND 127),  -- 位 0 = 星期一
  buffer_after INTEGER CHECK (buffer_after BETWEEN 0 AND 120)                   -- NULL = 用设置里「其他占用后」的缓冲
) STRICT;

-- 默认作息：开题报告 4.3 的例子。起床洗漱后不留缓冲（例子里 07:10 起就是空闲）
INSERT INTO routine (name, start_time, end_time, weekdays, buffer_after) VALUES
  ('起床洗漱', '07:00', '07:10', 127, 0),
  ('早饭、去教室', '07:35', '08:00', 127, NULL),
  ('午饭午休', '11:40', '13:30', 127, NULL),
  ('晚饭和洗漱', '17:30', '19:20', 127, NULL);

-- 排程块：任务的一个阶段。planned = 排好了还没勾；done = 勾掉了。
-- 过了结束时间还是 planned 的就是「等待反馈」（开题 4.7），不单独存。
CREATE TABLE schedule_block (
  id         INTEGER PRIMARY KEY,
  task_id    INTEGER NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  start_min  INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min    INTEGER NOT NULL CHECK (end_min > start_min AND end_min <= 1440),
  status     TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done')),
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX schedule_block_by_date ON schedule_block (date, start_min);
CREATE INDEX schedule_block_by_task ON schedule_block (task_id);

-- 每日必做的减量：排程只给建议，用户同意后才写这里（6 号分支写），下次重排按它排
CREATE TABLE daily_reduction (
  task_id INTEGER NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  date    TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 0 AND 6000),
  PRIMARY KEY (task_id, date)
) STRICT, WITHOUT ROWID;
