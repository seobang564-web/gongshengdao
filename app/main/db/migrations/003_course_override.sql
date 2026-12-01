-- 003 调课覆盖（开题报告 3.6、3.7）：停课、改时间、改教室、补课。
-- 调课不改原课表，另存一条记录；查某天的课时先按课表 + 周次位图算，再依次叠加当天的记录（app/shared/timetable/override.ts）。
-- 撤销一条调课 = 删掉这一行。
-- 日期 'YYYY-MM-DD'、节次是整数（和 course_slot 一样），钟点由 period_config 换算。

CREATE TABLE course_override (
  id         INTEGER PRIMARY KEY,
  action     TEXT NOT NULL CHECK (action IN ('cancel', 'move', 'room', 'makeup')),
  -- 停课 / 改时间 / 改教室：原来上课的那天；补课：补课那天
  date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  -- 改的是哪个上课时段；补课没有（课表里本来就没有这节）
  slot_id    INTEGER REFERENCES course_slot (id) ON DELETE CASCADE,
  -- 哪门课：停课 / 改时间 / 改教室时就是 slot 所属的课，补课靠它知道补哪门
  course_id  INTEGER NOT NULL REFERENCES course (id) ON DELETE CASCADE,
  -- 只有改时间用：调到哪天（可以就是原来那天）
  new_date   TEXT CHECK (new_date IS NULL OR new_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  -- 改时间 / 补课：第几节到第几节
  new_start  INTEGER CHECK (new_start IS NULL OR new_start BETWEEN 1 AND 14),
  new_end    INTEGER CHECK (new_end IS NULL OR new_end BETWEEN new_start AND 14),
  -- 改教室必填；改时间 / 补课可选，空 = 沿用原来的教室（补课没有原教室，就是不写）
  new_room   TEXT CHECK (new_room IS NULL OR length(trim(new_room)) > 0),
  note       TEXT NOT NULL DEFAULT '',
  -- 谁加的：设置页手动加，还是聊天里由模型调 report_course_change 加（14 号分支）
  origin     TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'chat')),
  created_at INTEGER NOT NULL,                  -- 毫秒时间戳

  -- 每种动作该有、不该有哪些字段
  CHECK (
    (action = 'cancel' AND slot_id IS NOT NULL AND new_date IS NULL AND new_start IS NULL AND new_end IS NULL AND new_room IS NULL)
    OR (action = 'move' AND slot_id IS NOT NULL AND new_date IS NOT NULL AND new_start IS NOT NULL AND new_end IS NOT NULL)
    OR (action = 'room' AND slot_id IS NOT NULL AND new_date IS NULL AND new_start IS NULL AND new_end IS NULL AND new_room IS NOT NULL)
    OR (action = 'makeup' AND slot_id IS NULL AND new_date IS NULL AND new_start IS NOT NULL AND new_end IS NOT NULL)
  )
) STRICT;

-- 一节课在一天里只能有一条调课（停课、改时间、改教室三选一；改时间可以顺带改教室）
CREATE UNIQUE INDEX course_override_one_per_lesson ON course_override (slot_id, date) WHERE slot_id IS NOT NULL;
CREATE INDEX course_override_by_date ON course_override (date);
CREATE INDEX course_override_by_new_date ON course_override (new_date) WHERE new_date IS NOT NULL;
