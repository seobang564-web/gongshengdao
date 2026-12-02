-- 008 聊天（9 号分支，开题 5.2、5.3、5.8）
-- 聊天记录只存在本机（SPEC-0-3）；发给模型的只有当次要用的最近 20 轮 + 摘要。

-- 每一条聊天：用户说的、人物回的；tool 留给 10 号（工具调用的结果）
CREATE TABLE chat_message (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  persona      TEXT NOT NULL DEFAULT 'elaina',     -- 和谁聊的（11 号加老师；记忆是共用的）
  role         TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content      TEXT NOT NULL,
  -- ok 正常；offline 两家模型都不可用时的固定回复；stopped 用户中途停止；error 程序出错
  -- 只有 ok 的进下一次的上下文
  status       TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'offline', 'stopped', 'error')),
  model        TEXT,                               -- 哪个模型回的；用户的话、离线回复是 NULL
  tool_calls   TEXT,                               -- 10 号：人物发起的工具调用（JSON）
  tool_call_id TEXT,                               -- 10 号：工具结果对应哪一次调用
  created_at   INTEGER NOT NULL                    -- 毫秒时间戳
) STRICT;

CREATE INDEX chat_message_by_persona ON chat_message (persona, id);

-- 更早对话的摘要：每个人物一行。最近 20 轮以外的对话由模型压成一段，upto_id 是压到了哪条（含）
CREATE TABLE chat_summary (
  persona    TEXT PRIMARY KEY,
  upto_id    INTEGER NOT NULL,
  content    TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
