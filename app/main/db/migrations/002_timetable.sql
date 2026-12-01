-- 002 课表：学期、节次、课程、上课时段（开题报告 3.7）
-- 调课覆盖（course_override）是 3 号分支的，不在这里建。
-- 日期存成 'YYYY-MM-DD'、钟点存成 'HH:MM' 的文字：它们是「当地日历上的那一天 / 那个钟点」，
-- 不是某个时刻，存毫秒时间戳反而会被时区带偏。

-- 学期：只有一行，记第 1 周的周一。由「今天是第几周」倒推出来（app/shared/timetable/term.ts）
CREATE TABLE term (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  week1_monday TEXT NOT NULL CHECK (week1_monday GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  updated_at   INTEGER NOT NULL                 -- 毫秒时间戳
) STRICT;

-- 节次：每节课的起止钟点，由节次设置生成（app/shared/timetable/periods.ts），生成后每行也能手改。
-- 一天几节因校而异（开题的例子 10 节，有的学校 11、12 节），最多 14 节；行数就是节数。
CREATE TABLE period_config (
  period     INTEGER PRIMARY KEY CHECK (period BETWEEN 1 AND 14),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time   TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time > start_time)
) STRICT;

-- 默认节次：开题报告 3.5 的例子（第 1 节 08:00、每节 45 分钟、短休 5、长休 25、第 5 节 14:00、第 9 节 19:00）
INSERT INTO period_config (period, start_time, end_time) VALUES
  (1, '08:00', '08:45'),
  (2, '08:50', '09:35'),
  (3, '10:00', '10:45'),
  (4, '10:50', '11:35'),
  (5, '14:00', '14:45'),
  (6, '14:50', '15:35'),
  (7, '16:00', '16:45'),
  (8, '16:50', '17:35'),
  (9, '19:00', '19:45'),
  (10, '19:50', '20:35');

-- 课程：一门课
CREATE TABLE course (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  teacher    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- 上课时段：一门课在一周里的一次课，一门课可以有多条。
-- weeks 是上课周的位图：第 n 周上课 ⇔ 第 n−1 位是 1（第 1 周是最低位），共 20 位。
-- weeks_text 留着课表上原来的写法（或位图的规范写法），核对页和编辑框显示用。
-- 调课覆盖记录会指向这里的 id，所以编辑课程时已有的时段保留原 id（app/main/db/timetable.ts）。
CREATE TABLE course_slot (
  id           INTEGER PRIMARY KEY,
  course_id    INTEGER NOT NULL REFERENCES course (id) ON DELETE CASCADE,
  weekday      INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),          -- 1 = 星期一 … 7 = 星期日
  start_period INTEGER NOT NULL CHECK (start_period BETWEEN 1 AND 14),
  end_period   INTEGER NOT NULL CHECK (end_period BETWEEN start_period AND 14),
  weeks        INTEGER NOT NULL CHECK (weeks BETWEEN 1 AND 1048575),       -- 1 … 2^20 − 1
  weeks_text   TEXT NOT NULL,
  room         TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE INDEX course_slot_by_course ON course_slot (course_id);
CREATE INDEX course_slot_by_weekday ON course_slot (weekday);
