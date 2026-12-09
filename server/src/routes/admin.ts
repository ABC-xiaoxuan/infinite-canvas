import { readdirSync, rmdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import { resolve } from "node:path";

import { Hono } from "hono";

import { db } from "../db";
import { listBackups, runBackup } from "../lib/backup";
import { hashPassword } from "../lib/hash";
import { audit, deleteSetting, getSetting, setSetting, userFileQuota } from "../lib/store";
import type { AuthUser } from "../middleware/auth";

export const adminRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type UserRow = { id: string; username: string; role: string; disabled: number; created_at: string };

function userCount() {
    return (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
}

adminRoutes.get("/users", (c) => {
    const rows = db.prepare("SELECT id, username, role, disabled, created_at FROM users ORDER BY created_at ASC").all() as UserRow[];
    const counts = db.prepare("SELECT user_id, COUNT(*) AS projects FROM canvas_projects WHERE deleted_at IS NULL GROUP BY user_id").all() as Array<{ user_id: string; projects: number }>;
    const projectMap = new Map(counts.map((row) => [row.user_id, row.projects]));
    const users = rows.map((row) => ({
        id: row.id,
        username: row.username,
        role: row.role,
        disabled: Boolean(row.disabled),
        createdAt: row.created_at,
        projects: projectMap.get(row.id) || 0,
    }));
    return c.json({ ok: true, data: { users } });
});

adminRoutes.post("/users", async (c) => {
    const body = await c.req.json<{ username?: string; password?: string; role?: string }>();
    const username = body.username?.trim() || "";
    const password = body.password || "";
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    const role = body.role === "admin" ? "admin" : "user";
    if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) return c.json({ ok: false, error: "username-taken" }, 409);
    db.prepare("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)").run(
        crypto.randomUUID(),
        username,
        hashPassword(password),
        role,
        new Date().toISOString(),
    );
    audit((c.get("user") as AuthUser).username, "admin_create_user", username, `role:${role}`);
    return c.json({ ok: true, data: {} }, 201);
});

adminRoutes.post("/users/:id/disable", (c) => {
    const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(c.req.param("id")) as { id: string; role: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").run(target.id);
    // Kill live sessions so the ban takes effect immediately.
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    audit((c.get("user") as AuthUser).username, "admin_disable_user", target.id);
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/enable", (c) => {
    const result = db.prepare("UPDATE users SET disabled = 0 WHERE id = ?").run(c.req.param("id"));
    if (!result.changes) return c.json({ ok: false, error: "not-found" }, 404);
    audit((c.get("user") as AuthUser).username, "admin_enable_user", c.req.param("id"));
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/reset-password", async (c) => {
    const body = await c.req.json<{ password?: string }>();
    const password = body.password || "";
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    const result = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), c.req.param("id"));
    if (!result.changes) return c.json({ ok: false, error: "not-found" }, 404);
    // Force re-login everywhere after a credential reset.
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(c.req.param("id"));
    audit((c.get("user") as AuthUser).username, "admin_reset_password", c.req.param("id"));
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/role", async (c) => {
    const body = await c.req.json<{ role?: string }>();
    if (body.role !== "admin" && body.role !== "user") return c.json({ ok: false, error: "invalid-role" }, 400);
    const target = db.prepare("SELECT id FROM users WHERE id = ?").get(c.req.param("id")) as { id: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    // Guard against demoting the last admin and locking management out.
    if (body.role === "user") {
        const admins = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }).n;
        const targetIsAdmin = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE id = ? AND role = 'admin'").get(target.id) as { n: number }).n;
        if (targetIsAdmin && admins <= 1) return c.json({ ok: false, error: "last-admin" }, 409);
    }
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(body.role, target.id);
    audit((c.get("user") as AuthUser).username, "admin_change_role", target.id, `role:${body.role}`);
    return c.json({ ok: true, data: {} });
});

adminRoutes.delete("/users/:id", async (c) => {
    const id = c.req.param("id");
    const body = await c.req.json<{ confirmUsername?: string }>().catch(() => ({ confirmUsername: "" }));
    const target = db.prepare("SELECT id, username, role FROM users WHERE id = ?").get(id) as { id: string; username: string; role: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    if (body.confirmUsername !== target.username) return c.json({ ok: false, error: "confirm-username-mismatch" }, 400);
    if (target.role === "admin" && (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get() as { n: number }).n <= 1) {
        return c.json({ ok: false, error: "last-admin" }, 409);
    }
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    gcOrphanFiles();
    audit((c.get("user") as AuthUser).username, "admin_delete_user", target.username);
    return c.json({ ok: true, data: {} });
});

/** Remove file blobs no longer referenced by any asset row (e.g. after a user deletion). */
function gcOrphanFiles() {
    const filesDir = resolve(process.env.DATA_DIR || "data", "files");
    if (!existsSync(filesDir)) return;
    const known = new Set(
        (db.prepare("SELECT id FROM files").all() as Array<{ id: string }>).map((row) => row.id),
    );
    for (const bucket of readdirSync(filesDir)) {
        const bucketDir = resolve(filesDir, bucket);
        for (const shard of readdirSync(bucketDir)) {
            const shardDir = resolve(bucketDir, shard);
            for (const name of readdirSync(shardDir)) {
                if (known.has(name)) continue;
                try {
                    unlinkSync(resolve(shardDir, name));
                } catch {
                    continue;
                }
            }
            if (!readdirSync(shardDir).length) {
                try {
                    rmdirSync(shardDir);
                } catch {
                    // Non-empty race; skip.
                }
            }
        }
        if (!readdirSync(bucketDir).length) {
            try {
                rmdirSync(bucketDir);
            } catch {
                // Skip.
            }
        }
        void statSync;
    }
}

adminRoutes.get("/invite-code", (c) => {
    return c.json({ ok: true, data: { inviteCode: getSetting("invite_code") } });
});

adminRoutes.put("/invite-code", async (c) => {
    const body = await c.req.json<{ inviteCode?: string }>();
    const code = body.inviteCode?.trim() || "";
    if (code) setSetting("invite_code", code);
    else deleteSetting("invite_code");
    audit((c.get("user") as AuthUser).username, "admin_set_invite_code", "", code ? "set" : "cleared");
    return c.json({ ok: true, data: { inviteCode: code } });
});

adminRoutes.get("/quota", (c) => {
    return c.json({ ok: true, data: { quotaMb: getSetting("file_quota_mb") ? Number(getSetting("file_quota_mb")) : 0 } });
});

adminRoutes.put("/quota", async (c) => {
    const body = await c.req.json<{ quotaMb?: number }>();
    const value = Number(body.quotaMb || 0);
    if (!Number.isFinite(value) || value < 0) return c.json({ ok: false, error: "invalid-quota" }, 400);
    if (value > 0) setSetting("file_quota_mb", String(Math.round(value)));
    else deleteSetting("file_quota_mb");
    audit((c.get("user") as AuthUser).username, "admin_set_quota", "", `mb:${value}`);
    return c.json({ ok: true, data: { quotaMb: value } });
});

adminRoutes.get("/ai-usage", (c) => {
    const perUser = db
        .prepare(
            `SELECT u.id, u.username,
                COUNT(a.id) AS requests,
                COALESCE(SUM(a.request_bytes), 0) AS requestBytes,
                COALESCE(SUM(a.response_bytes), 0) AS responseBytes,
                SUM(CASE WHEN a.status >= 400 THEN 1 ELSE 0 END) AS failedRequests
            FROM users u LEFT JOIN ai_usage a ON a.user_id = u.id
            GROUP BY u.id ORDER BY requests DESC`,
        )
        .all() as Array<{ id: string; username: string; requests: number; requestBytes: number; responseBytes: number; failedRequests: number }>;
    const byHost = db
        .prepare("SELECT host, COUNT(*) AS requests, COALESCE(SUM(request_bytes), 0) AS requestBytes, COALESCE(SUM(response_bytes), 0) AS responseBytes FROM ai_usage GROUP BY host ORDER BY requests DESC LIMIT 20")
        .all() as Array<{ host: string; requests: number; requestBytes: number; responseBytes: number }>;
    return c.json({ ok: true, data: { perUser, byHost } });
});

adminRoutes.get("/audit-log", (c) => {
    const limit = Math.min(500, Math.max(1, Number(c.req.query("limit") || 100)));
    const rows = db.prepare("SELECT actor, action, target, detail, created_at FROM audit_log ORDER BY id DESC LIMIT ?").all(limit) as Array<{
        actor: string;
        action: string;
        target: string;
        detail: string;
        created_at: string;
    }>;
    return c.json({
        ok: true,
        data: {
            events: rows.map((row) => ({ actor: row.actor, action: row.action, target: row.target, detail: row.detail, createdAt: row.created_at })),
        },
    });
});

adminRoutes.get("/backups", (c) => {
    return c.json({ ok: true, data: { backups: listBackups() } });
});

adminRoutes.post("/backups", (c) => {
    try {
        const path = runBackup();
        audit((c.get("user") as AuthUser).username, "admin_backup", "", path);
        return c.json({ ok: true, data: { backups: listBackups() } });
    } catch {
        return c.json({ ok: false, error: "backup-failed" }, 500);
    }
});

adminRoutes.get("/usage", (c) => {
    const perUser = db
        .prepare(
            `SELECT u.id, u.username,
                (SELECT COUNT(*) FROM canvas_projects p WHERE p.user_id = u.id AND p.deleted_at IS NULL) AS projects,
                (SELECT COUNT(*) FROM generation_logs g WHERE g.user_id = u.id AND g.deleted_at IS NULL) AS logs,
                (SELECT COUNT(*) FROM assets a WHERE a.user_id = u.id AND a.deleted_at IS NULL) AS assets,
                COALESCE((SELECT SUM(f.size) FROM files f WHERE f.user_id = u.id), 0) AS fileBytes
            FROM users u ORDER BY fileBytes DESC`,
        )
        .all() as Array<{ id: string; username: string; projects: number; logs: number; assets: number; fileBytes: number }>;
    const totals = {
        projects: (db.prepare("SELECT COUNT(*) AS n FROM canvas_projects WHERE deleted_at IS NULL").get() as { n: number }).n,
        logs: (db.prepare("SELECT COUNT(*) AS n FROM generation_logs WHERE deleted_at IS NULL").get() as { n: number }).n,
        assets: (db.prepare("SELECT COUNT(*) AS n FROM assets WHERE deleted_at IS NULL").get() as { n: number }).n,
        fileBytes: (db.prepare("SELECT COALESCE(SUM(size), 0) AS n FROM files").get() as { n: number }).n,
        users: userCount(),
    };
    return c.json({ ok: true, data: { perUser, totals } });
});
