-- 009 聊天里的卡片（10 号分支，开题 5.4）：工具执行后显示在那句回复下面
--   结果卡 result：加了任务、记了进度、加了活动（不冲突）——可一键撤销
--   待确认卡 proposal：活动有冲突、调课、减量——6 号的方案，用户点「确认调整 / 暂不调整 / 放弃」才写
-- 只在本机，不发给模型（模型只看到 chat_message.tool_calls 里的一句话结果）。

CREATE TABLE chat_card (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES chat_message (id) ON DELETE CASCADE,
  tool       TEXT NOT NULL CHECK (tool IN ('add_task', 'update_progress', 'add_event', 'report_course_change', 'reduce_daily')),
  type       TEXT NOT NULL CHECK (type IN ('result', 'proposal')),
  -- 结果卡 done → undone；待确认卡 pending → applied / kept / discarded / expired
  status     TEXT NOT NULL CHECK (status IN ('done', 'undone', 'pending', 'applied', 'kept', 'discarded', 'expired')),
  body       TEXT NOT NULL,                      -- JSON：结果卡的标题、几行字、撤销要的 id；待确认卡是整个方案
  note       TEXT,                               -- 处理完以后的一句话
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX chat_card_by_message ON chat_card (message_id);
