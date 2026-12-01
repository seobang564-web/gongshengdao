-- 005 排程块的 id 只增不复用（5 号分支）
-- 004 的 schedule_block 用的是普通 INTEGER PRIMARY KEY：删掉最大的那条以后，SQLite 会把它的 id 给下一条新块。
-- 重排会把还没开始的块整批删掉重插，结果「同一个 id 换成了另一段」：页面没刷新时点勾选可能勾到别的段，
-- 7 号的提醒按块 id 记，也可能提醒错。加 AUTOINCREMENT 以后，删掉的 id 不会再出现，旧 id 只会「找不到」。
-- 没有别的表引用 schedule_block，可以直接重建。

CREATE TABLE schedule_block_new (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  date       TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  start_min  INTEGER NOT NULL CHECK (start_min BETWEEN 0 AND 1439),
  end_min    INTEGER NOT NULL CHECK (end_min > start_min AND end_min <= 1440),
  status     TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done')),
  created_at INTEGER NOT NULL
) STRICT;

INSERT INTO schedule_block_new (id, task_id, date, start_min, end_min, status, created_at)
  SELECT id, task_id, date, start_min, end_min, status, created_at FROM schedule_block;

DROP TABLE schedule_block;
ALTER TABLE schedule_block_new RENAME TO schedule_block;

CREATE INDEX schedule_block_by_date ON schedule_block (date, start_min);
CREATE INDEX schedule_block_by_task ON schedule_block (task_id);
