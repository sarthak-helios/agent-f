const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'fieldbrief.db');

const db = new Database(DB_PATH);

// WAL mode = faster writes, safe for concurrent reads
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT    UNIQUE NOT NULL,
    password_hash TEXT    NOT NULL,
    display_name  TEXT,
    domain        TEXT    NOT NULL DEFAULT 'telecom',
    is_admin      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT    DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS domain_configs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    domain        TEXT UNIQUE NOT NULL,
    display_name  TEXT NOT NULL,
    prompt_config TEXT NOT NULL DEFAULT '{}',
    field_labels  TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS work_orders (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wo_id      TEXT    NOT NULL,
    domain     TEXT    NOT NULL,
    data       TEXT    NOT NULL,
    created_at TEXT    DEFAULT (datetime('now')),
    UNIQUE(user_id, wo_id)
  );

  CREATE TABLE IF NOT EXISTS packs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    wo_id      TEXT    NOT NULL,
    pack_type  TEXT    NOT NULL CHECK(pack_type IN ('start','end')),
    data       TEXT    NOT NULL,
    created_at TEXT    DEFAULT (datetime('now')),
    updated_at TEXT    DEFAULT (datetime('now')),
    UNIQUE(user_id, wo_id, pack_type)
  );

  CREATE TABLE IF NOT EXISTS work_order_states (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    work_order_id      INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_brief         INTEGER NOT NULL DEFAULT 0,
    read_nba           INTEGER NOT NULL DEFAULT 0,
    read_carry         INTEGER NOT NULL DEFAULT 0,
    completed_steps    TEXT    NOT NULL DEFAULT '[]',
    step_notes         TEXT    NOT NULL DEFAULT '{}',
    draft_closure_note TEXT,
    created_at         TEXT    DEFAULT (datetime('now')),
    updated_at         TEXT    DEFAULT (datetime('now')),
    UNIQUE(work_order_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS llm_generation_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    work_order_id   INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    pack_type       TEXT    NOT NULL CHECK(pack_type IN ('start','end')),
    status          TEXT    NOT NULL CHECK(status IN ('pending','success','error')),
    duration_ms     INTEGER,
    tokens_used     INTEGER,
    error_message   TEXT,
    created_at      TEXT    DEFAULT (datetime('now'))
  );
`);

module.exports = db;
