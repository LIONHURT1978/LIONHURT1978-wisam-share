CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  files_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','connecting','completed','cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transfers_receiver_status ON transfers(receiver_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_transfers_sender_status ON transfers(sender_id, status, created_at);
