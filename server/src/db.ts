import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

const dataDir = resolve(process.env.DATA_DIR || "data");
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

export const db = new Database(resolve(dataDir, "app.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    disabled INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    expires_at TEXT,
    last_login_at TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS configs (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS canvas_projects (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (id, user_id)
);
CREATE TABLE IF NOT EXISTS generation_logs (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    domain TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (id, user_id, domain)
);
CREATE TABLE IF NOT EXISTS assets (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    PRIMARY KEY (id, user_id)
);
CREATE TABLE IF NOT EXISTS files (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    size INTEGER NOT NULL,
    mime TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_canvas_projects_user ON canvas_projects(user_id);
CREATE INDEX IF NOT EXISTS idx_generation_logs_user ON generation_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_assets_user ON assets(user_id);
CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id);
`);

// Migration for pre-existing databases: upgrade files table to composite primary key (id, user_id)
// so two users uploading the exact same file hash never overwrite each other's ownership.
{
    const fileCols = db.prepare("PRAGMA table_info(files)").all() as Array<{ name: string; pk: number }>;
    const userIdCol = fileCols.find((col) => col.name === "user_id");
    if (userIdCol && userIdCol.pk === 0) {
        const migrateFiles = db.transaction(() => {
            db.exec(`
                CREATE TABLE files_v2 (
                    id TEXT NOT NULL,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    size INTEGER NOT NULL,
                    mime TEXT NOT NULL,
                    path TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (id, user_id)
                );
                INSERT OR IGNORE INTO files_v2 (id, user_id, size, mime, path, created_at)
                SELECT id, user_id, size, mime, path, created_at FROM files;
                DROP TABLE files;
                ALTER TABLE files_v2 RENAME TO files;
                CREATE INDEX IF NOT EXISTS idx_files_user ON files(user_id);
            `);
        });
        migrateFiles();
    }
}

// Migration for pre-existing databases: add columns/tables created later than the initial schema.
for (const sql of [
    "ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE users ADD COLUMN note TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN expires_at TEXT",
    "ALTER TABLE users ADD COLUMN last_login_at TEXT",
    "ALTER TABLE users ADD COLUMN daily_ai_limit INTEGER",
    "ALTER TABLE users ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'",
    "ALTER TABLE users ADD COLUMN register_source TEXT NOT NULL DEFAULT 'admin'",
]) {
    try {
        db.exec(sql);
    } catch {
        // Column already exists.
    }
}
db.exec(`CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invite_codes (
    code TEXT PRIMARY KEY,
    note TEXT NOT NULL DEFAULT '',
    max_uses INTEGER NOT NULL DEFAULT 1,
    used_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    trial_days INTEGER NOT NULL DEFAULT 0,
    daily_ai_limit INTEGER,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invite_codes_created ON invite_codes(created_at);`);

// AI usage metadata: one row per proxied AI request. No prompt/response content, only counts, model, tokens and sizes.
db.exec(`CREATE TABLE IF NOT EXISTS ai_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    host TEXT NOT NULL,
    method TEXT NOT NULL,
    status INTEGER NOT NULL,
    request_bytes INTEGER NOT NULL,
    response_bytes INTEGER NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    channel_name TEXT NOT NULL DEFAULT '',
    capability TEXT NOT NULL DEFAULT '',
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    counted INTEGER NOT NULL DEFAULT 0,
    day_key TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at);`);

for (const sql of [
    "ALTER TABLE ai_usage ADD COLUMN model TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ai_usage ADD COLUMN channel_name TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ai_usage ADD COLUMN capability TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE ai_usage ADD COLUMN prompt_tokens INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ai_usage ADD COLUMN completion_tokens INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ai_usage ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ai_usage ADD COLUMN counted INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE ai_usage ADD COLUMN day_key TEXT NOT NULL DEFAULT ''",
]) {
    try {
        db.exec(sql);
    } catch {
        // Column already exists.
    }
}

db.exec(`CREATE INDEX IF NOT EXISTS idx_ai_usage_user_day ON ai_usage(user_id, day_key);
CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage(day_key);
CREATE INDEX IF NOT EXISTS idx_ai_usage_model ON ai_usage(model);`);

// Backfill Beijing day_key & counted flag for pre-existing ai_usage rows once.
db.exec(`UPDATE ai_usage
SET day_key = strftime('%Y-%m-%d', datetime(created_at, '+8 hours')),
    counted = CASE WHEN UPPER(method) IN ('POST', 'PUT', 'PATCH') THEN 1 ELSE 0 END
WHERE day_key = '' AND created_at != '';`);

// Security-relevant audit events (login failures, admin actions, bans, deletions).
db.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);`);

/** Periodically drop expired sessions; cheap enough to call on every boot and once per hour at runtime. */
export function pruneExpiredSessions() {
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());
}
