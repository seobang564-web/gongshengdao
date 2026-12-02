-- 010 记忆与主动消息（11 号分支，开题 5.5、5.7）
-- 记忆只在本机（SPEC-0-3）；向量由识别服务里的 bge-small-zh 在本机算。
-- 界面上没有记忆清单，只有「删除全部记忆」（连聊天记录一起清，课表、任务、作息保留）。

CREATE TABLE memory (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  content      TEXT NOT NULL,                          -- 一句话，用户视角，例如「12 月 10 日（周三）考研模拟考，有点紧张」
  type         TEXT NOT NULL CHECK (type IN ('experience', 'preference', 'emotion', 'plan')),
  importance   INTEGER NOT NULL CHECK (importance BETWEEN 1 AND 5),
  follow_at    INTEGER,                                -- 跟进时刻（毫秒）；NULL = 不用跟进
  followed_at  INTEGER,                                -- 已经处理过跟进的时刻（只问一次）
  follow_state TEXT CHECK (follow_state IN ('done', 'skipped')),  -- done 问过了；skipped 过了太久没见到用户，不问了
  embedding    BLOB,                                   -- 512 个 float32 小端（已归一化）；NULL = 还没向量化（模型没装 / 识别服务没起来）
  embed_model  TEXT,                                   -- 哪个模型算的（换模型时重算）
  mentions     INTEGER NOT NULL DEFAULT 1,             -- 被说起（合并）过几次
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL                        -- 最后一次被说起；新近度按它算
) STRICT;

CREATE INDEX memory_due ON memory (follow_at) WHERE follow_at IS NOT NULL AND followed_at IS NULL;

-- 人物先开口的消息（主动消息）：种类，和关联的提醒（reminder.id）或记忆（memory.id）
ALTER TABLE chat_message ADD COLUMN proactive TEXT
  CHECK (proactive IN ('progress_check', 'deadline_risk', 'deadline_overdue', 'followup', 'greeting'));
ALTER TABLE chat_message ADD COLUMN ref_id INTEGER;
