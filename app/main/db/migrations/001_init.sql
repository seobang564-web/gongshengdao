-- 001 初始：设置表
-- 只放应用自己的设置。课表、任务、排程、聊天这些业务表由各自的功能分支加（002 起）。
-- 密钥不存这里：模型密钥用 safeStorage 加密后另存（12 号分支）。

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,       -- JSON 文本
  updated_at INTEGER NOT NULL     -- 毫秒时间戳
) STRICT, WITHOUT ROWID;
