import { db } from "../db";

export function audit(actor: string, action: string, target = "", detail = "") {
    db.prepare("INSERT INTO audit_log (actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)").run(
        actor,
        action,
        target,
        detail,
        new Date().toISOString(),
    );
}

export function getSetting(key: string) {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? "";
}

export function setSetting(key: string, value: string) {
    db.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function deleteSetting(key: string) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
}

/** Per-user file quota in bytes; 0 or empty means unlimited. */
export function userFileQuota() {
    const value = Number(getSetting("file_quota_mb") || 0);
    return value > 0 ? value * 1024 * 1024 : 0;
}

export function userFileBytes(userId: string) {
    return (db.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE user_id = ?").get(userId) as { n: number }).n;
}
