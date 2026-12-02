-- 006 临时活动与重排确认（6 号分支，开题报告 4.6）
-- 日期 'YYYY-MM-DD'、钟点 'HH:MM' 是当地日历上的那一天 / 那个钟点（同 002、004）。

-- 临时活动：只占某一天里的一段时间（班会、讲座……），不重复，不跨午夜。
-- 排程时当成这天的占用（结束后留「其他占用后」的缓冲），见 buildPlanInput。
CREATE TABLE event (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL CHECK (length(trim(title)) > 0),
  date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time   TEXT NOT NULL CHECK ((end_time GLOB '[0-2][0-9]:[0-5][0-9]' OR end_time = '24:00') AND end_time > start_time),
  origin     TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'chat')),
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX event_by_date ON event (date, start_time);

-- 「暂不调整」时用户要保留原样的块：以后每次重排都当成保留块，不挪（直到勾选、没做或「重新安排」）
ALTER TABLE schedule_block ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));
