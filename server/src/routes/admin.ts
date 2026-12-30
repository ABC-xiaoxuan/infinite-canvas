import { randomInt } from "node:crypto";
import { readdirSync, rmdirSync, statSync, unlinkSync, existsSync } from "node:fs";
import { resolve } from "node:path";

import { Hono } from "hono";

import { db } from "../db";
import { listBackups, runBackup } from "../lib/backup";
import { getGlobalModelConfig, MANAGED_KEY_PLACEHOLDER, saveGlobalModelConfig } from "../lib/global-config";
import { hashPassword } from "../lib/hash";
import {
    buildPriceMap,
    estimateCostForModel,
    getModelPricingConfig,
    listKnownModels,
    roundCurrency,
    saveModelPricingConfig,
} from "../lib/model-pricing";
import {
    generateInviteCode,
    getRegistrationSettings,
    getSiteAnnouncement,
    saveRegistrationSettings,
    saveSiteAnnouncement,
    serializeInviteCode,
    type InviteCodeRow,
} from "../lib/registration";
import { audit, deleteSetting, getSetting, setSetting } from "../lib/store";
import {
    beijingDayKey,
    beijingDayKeyOffset,
    getGlobalDailyAiLimit,
    parseUserDailyAiLimit,
    resolveEffectiveLimit,
    setGlobalDailyAiLimit,
} from "../lib/usage-quota";
import { isUserExpired, type AuthUser } from "../middleware/auth";

export const adminRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type UserRow = {
    id: string;
    username: string;
    role: string;
    disabled: number;
    note: string;
    expires_at: string | null;
    last_login_at: string | null;
    daily_ai_limit: number | null;
    approval_status: string;
    register_source: string;
    created_at: string;
};

const USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;
const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

function generateRandomPassword(length = 12): string {
    let out = "";
    for (let i = 0; i < length; i += 1) {
        out += PASSWORD_ALPHABET[randomInt(0, PASSWORD_ALPHABET.length)];
    }
    return out;
}

function normalizeNote(note: unknown): string {
    if (typeof note !== "string") return "";
    return note.trim().slice(0, 200);
}

function parseExpiresAt(raw: unknown): { ok: true; value: string | null } | { ok: false } {
    if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
    if (typeof raw !== "string") return { ok: false };
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return { ok: false };
    return { ok: true, value: date.toISOString() };
}

function activeAdminCount(nowIso = new Date().toISOString()): number {
    return (
        db
            .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND (expires_at IS NULL OR expires_at > ?)")
            .get(nowIso) as { n: number }
    ).n;
}

function userCount() {
    return (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
}

function resolveAdminSyncPayload(adminId: string): string | null {
    const global = getGlobalModelConfig();
    if (global.config) return JSON.stringify(global.config);
    const row = db.prepare("SELECT data FROM configs WHERE user_id = ?").get(adminId) as { data: string } | undefined;
    return row?.data || null;
}

function copyAdminConfigToUser(adminId: string, targetUserId: string): boolean {
    const payload = resolveAdminSyncPayload(adminId);
    if (!payload) return false;
    const now = new Date().toISOString();
    db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).run(targetUserId, payload, now);
    return true;
}

adminRoutes.get("/users", (c) => {
    const nowIso = new Date().toISOString();
    const todayKey = beijingDayKey();
    const globalLimit = getGlobalDailyAiLimit();
    const rows = db
        .prepare("SELECT id, username, role, disabled, note, expires_at, last_login_at, daily_ai_limit, approval_status, register_source, created_at FROM users ORDER BY created_at DESC")
        .all() as UserRow[];
    const counts = db.prepare("SELECT user_id, COUNT(*) AS projects FROM canvas_projects WHERE deleted_at IS NULL GROUP BY user_id").all() as Array<{ user_id: string; projects: number }>;
    const configRows = db.prepare("SELECT user_id FROM configs").all() as Array<{ user_id: string }>;
    const todayRows = db
        .prepare("SELECT user_id, COUNT(*) AS n FROM ai_usage WHERE day_key = ? AND counted = 1 AND status < 400 GROUP BY user_id")
        .all(todayKey) as Array<{ user_id: string; n: number }>;
    const projectMap = new Map(counts.map((row) => [row.user_id, row.projects]));
    const configSet = new Set(configRows.map((row) => row.user_id));
    const todayMap = new Map(todayRows.map((row) => [row.user_id, row.n]));
    const users = rows.map((row) => {
        const resolved = resolveEffectiveLimit(row.role, row.daily_ai_limit, globalLimit);
        return {
            id: row.id,
            username: row.username,
            role: row.role,
            disabled: Boolean(row.disabled),
            note: row.note || "",
            expiresAt: row.expires_at,
            expired: isUserExpired(row.expires_at, nowIso),
            lastLoginAt: row.last_login_at,
            dailyAiLimit: row.daily_ai_limit,
            effectiveDailyLimit: resolved.unlimited ? 0 : resolved.limit,
            limitSource: resolved.source,
            approvalStatus: row.approval_status || "approved",
            registerSource: row.register_source || "admin",
            todayAiCalls: todayMap.get(row.id) || 0,
            createdAt: row.created_at,
            projects: projectMap.get(row.id) || 0,
            hasConfig: configSet.has(row.id),
        };
    });
    return c.json({ ok: true, data: { users, globalDailyLimit: globalLimit, dayKey: todayKey } });
});

adminRoutes.post("/users", async (c) => {
    const body = await c.req.json<{
        username?: string;
        password?: string;
        role?: string;
        note?: string;
        expiresAt?: string | null;
        dailyAiLimit?: number | null;
        copyConfig?: boolean;
    }>();
    const username = body.username?.trim() || "";
    const password = body.password || "";
    if (!USERNAME_RE.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    const parsedExpiry = parseExpiresAt(body.expiresAt);
    if (!parsedExpiry.ok) return c.json({ ok: false, error: "invalid-expires-at" }, 400);
    const parsedLimit = parseUserDailyAiLimit(body.dailyAiLimit);
    if (!parsedLimit.ok) return c.json({ ok: false, error: "invalid-daily-limit" }, 400);
    const role = body.role === "admin" ? "admin" : "user";
    const note = normalizeNote(body.note);
    if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) return c.json({ ok: false, error: "username-taken" }, 409);
    const admin = c.get("user") as AuthUser;
    const newId = crypto.randomUUID();
    db.prepare("INSERT INTO users (id, username, password_hash, role, note, expires_at, daily_ai_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
        newId,
        username,
        hashPassword(password),
        role,
        note,
        parsedExpiry.value,
        parsedLimit.value,
        new Date().toISOString(),
    );
    const configCopied = body.copyConfig !== false ? copyAdminConfigToUser(admin.id, newId) : false;
    audit(
        admin.username,
        "admin_create_user",
        username,
        `role:${role};configCopied:${configCopied}${parsedExpiry.value ? `;expires:${parsedExpiry.value}` : ""}${parsedLimit.value !== null ? `;dailyLimit:${parsedLimit.value}` : ""}`,
    );
    return c.json({ ok: true, data: { id: newId, username, role, note, expiresAt: parsedExpiry.value, dailyAiLimit: parsedLimit.value, configCopied } }, 201);
});

adminRoutes.post("/users/batch", async (c) => {
    const body = await c.req.json<{
        items?: Array<{ username?: string; password?: string; note?: string }>;
        role?: string;
        copyConfig?: boolean;
        expiresAt?: string | null;
        dailyAiLimit?: number | null;
    }>();
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length < 1 || rawItems.length > 100) {
        return c.json({ ok: false, error: "invalid-batch-size" }, 400);
    }
    const parsedExpiry = parseExpiresAt(body.expiresAt);
    if (!parsedExpiry.ok) return c.json({ ok: false, error: "invalid-expires-at" }, 400);
    const parsedLimit = parseUserDailyAiLimit(body.dailyAiLimit);
    if (!parsedLimit.ok) return c.json({ ok: false, error: "invalid-daily-limit" }, 400);
    const role = body.role === "admin" ? "admin" : "user";
    const shouldCopyConfig = body.copyConfig !== false;

    const prepared: Array<{ username: string; password: string; note: string }> = [];
    const seen = new Set<string>();
    const invalidUsernames: string[] = [];
    const duplicateUsernames: string[] = [];

    for (const item of rawItems) {
        const username = (item.username || "").trim();
        if (!USERNAME_RE.test(username)) {
            invalidUsernames.push(username || "(空)");
            continue;
        }
        if (seen.has(username)) {
            duplicateUsernames.push(username);
            continue;
        }
        seen.add(username);
        const password = item.password?.trim() || generateRandomPassword(12);
        if (password.length < 6) {
            return c.json({ ok: false, error: "invalid-password" }, 400);
        }
        prepared.push({ username, password, note: normalizeNote(item.note) });
    }

    if (invalidUsernames.length) {
        return c.json({ ok: false, error: `invalid-username:${invalidUsernames.slice(0, 5).join(",")}` }, 400);
    }
    if (duplicateUsernames.length) {
        return c.json({ ok: false, error: `duplicate-username:${duplicateUsernames.slice(0, 5).join(",")}` }, 400);
    }

    const existingStmt = db.prepare("SELECT username FROM users WHERE username = ?");
    const taken = prepared.filter((item) => existingStmt.get(item.username)).map((item) => item.username);
    if (taken.length) {
        return c.json({ ok: false, error: `username-taken:${taken.slice(0, 5).join(",")}` }, 409);
    }

    const admin = c.get("user") as AuthUser;
    const adminConfigRow = shouldCopyConfig
        ? (db.prepare("SELECT data FROM configs WHERE user_id = ?").get(admin.id) as { data: string } | undefined)
        : undefined;
    const now = new Date().toISOString();
    const insertUser = db.prepare(
        "INSERT INTO users (id, username, password_hash, role, note, expires_at, daily_ai_limit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    const upsertConfig = db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    );

    const created: Array<{ id: string; username: string; password: string; role: string; note: string; expiresAt: string | null; dailyAiLimit: number | null; configCopied: boolean }> = [];
    const tx = db.transaction(() => {
        for (const item of prepared) {
            const newId = crypto.randomUUID();
            insertUser.run(newId, item.username, hashPassword(item.password), role, item.note, parsedExpiry.value, parsedLimit.value, now);
            let configCopied = false;
            if (adminConfigRow) {
                upsertConfig.run(newId, adminConfigRow.data, now);
                configCopied = true;
            }
            created.push({
                id: newId,
                username: item.username,
                password: item.password,
                role,
                note: item.note,
                expiresAt: parsedExpiry.value,
                dailyAiLimit: parsedLimit.value,
                configCopied,
            });
        }
    });
    tx();

    audit(
        admin.username,
        "admin_batch_create_users",
        `${created.length} users`,
        `role:${role};names:${created.slice(0, 5).map((u) => u.username).join(",")}${created.length > 5 ? "..." : ""}${parsedLimit.value !== null ? `;dailyLimit:${parsedLimit.value}` : ""}`,
    );
    return c.json({ ok: true, data: { created } }, 201);
});

adminRoutes.patch("/users/:id", async (c) => {
    const id = c.req.param("id");
    const target = db.prepare("SELECT id, username, role, disabled, note, expires_at, daily_ai_limit FROM users WHERE id = ?").get(id) as
        | { id: string; username: string; role: string; disabled: number; note: string; expires_at: string | null; daily_ai_limit: number | null }
        | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    const body = await c.req.json<{ note?: string; expiresAt?: string | null; dailyAiLimit?: number | null }>();
    const hasNote = body.note !== undefined;
    const hasExpiry = body.expiresAt !== undefined;
    const hasDailyLimit = body.dailyAiLimit !== undefined;
    if (!hasNote && !hasExpiry && !hasDailyLimit) return c.json({ ok: true, data: {} });

    const nextNote = hasNote ? normalizeNote(body.note) : target.note;
    let nextExpiry = target.expires_at;
    if (hasExpiry) {
        const parsed = parseExpiresAt(body.expiresAt);
        if (!parsed.ok) return c.json({ ok: false, error: "invalid-expires-at" }, 400);
        nextExpiry = parsed.value;
        if (target.role === "admin" && isUserExpired(nextExpiry) && !target.disabled && !isUserExpired(target.expires_at) && activeAdminCount() <= 1) {
            return c.json({ ok: false, error: "last-admin" }, 409);
        }
    }
    let nextDailyLimit = target.daily_ai_limit;
    if (hasDailyLimit) {
        const parsedLimit = parseUserDailyAiLimit(body.dailyAiLimit);
        if (!parsedLimit.ok) return c.json({ ok: false, error: "invalid-daily-limit" }, 400);
        nextDailyLimit = parsedLimit.value;
    }

    db.prepare("UPDATE users SET note = ?, expires_at = ?, daily_ai_limit = ? WHERE id = ?").run(nextNote, nextExpiry, nextDailyLimit, id);

    if (hasExpiry && isUserExpired(nextExpiry)) {
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    }

    const details = [
        hasNote ? `note:${nextNote}` : "",
        hasExpiry ? `expires:${nextExpiry || "never"}` : "",
        hasDailyLimit ? `dailyLimit:${nextDailyLimit === null ? "global" : nextDailyLimit}` : "",
    ]
        .filter(Boolean)
        .join(";");
    audit((c.get("user") as AuthUser).username, "admin_update_user", target.username, details);
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/kick", (c) => {
    const id = c.req.param("id");
    const target = db.prepare("SELECT id, username FROM users WHERE id = ?").get(id) as { id: string; username: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    const res = db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    audit((c.get("user") as AuthUser).username, "admin_kick_user", target.username, `sessions:${res.changes}`);
    return c.json({ ok: true, data: { revoked: res.changes } });
});

adminRoutes.post("/users/sync-config-all", (c) => {
    const admin = c.get("user") as AuthUser;
    const payload = resolveAdminSyncPayload(admin.id);
    if (!payload) return c.json({ ok: false, error: "admin-config-missing" }, 400);
    const targets = db.prepare("SELECT id FROM users WHERE id != ?").all(admin.id) as Array<{ id: string }>;
    const now = new Date().toISOString();
    const stmt = db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    );
    const tx = db.transaction(() => {
        for (const target of targets) {
            stmt.run(target.id, payload, now);
        }
    });
    tx();
    audit(admin.username, "admin_sync_all_configs", "all", `count:${targets.length}`);
    return c.json({ ok: true, data: { updated: targets.length } });
});

adminRoutes.post("/users/:id/sync-config", (c) => {
    const admin = c.get("user") as AuthUser;
    const target = db.prepare("SELECT id, username FROM users WHERE id = ?").get(c.req.param("id")) as { id: string; username: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    const ok = copyAdminConfigToUser(admin.id, target.id);
    if (!ok) return c.json({ ok: false, error: "admin-config-missing" }, 400);
    audit(admin.username, "admin_sync_user_config", target.username);
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/disable", (c) => {
    const target = db.prepare("SELECT id, username, role, disabled, expires_at FROM users WHERE id = ?").get(c.req.param("id")) as
        | { id: string; username: string; role: string; disabled: number; expires_at: string | null }
        | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    if (target.role === "admin" && !target.disabled && !isUserExpired(target.expires_at) && activeAdminCount() <= 1) {
        return c.json({ ok: false, error: "last-admin" }, 409);
    }
    db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").run(target.id);
    // Kill live sessions so the ban takes effect immediately.
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    audit((c.get("user") as AuthUser).username, "admin_disable_user", target.username);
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

const FETCH_MODELS_TIMEOUT_MS = 20_000;

function buildUpstreamModelsUrl(rawBaseUrl: string, apiFormat: "openai" | "gemini", apiKey: string): { requestUrl: URL; displayUrl: string } {
    const parsed = new URL(rawBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("invalid-protocol");
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    const lowerPath = cleanPath.toLowerCase();
    let nextPath: string;
    if (apiFormat === "gemini") {
        if (lowerPath.endsWith("/models")) nextPath = cleanPath;
        else if (lowerPath.endsWith("/v1") || lowerPath.endsWith("/v1beta") || lowerPath.endsWith("/v1alpha")) nextPath = `${cleanPath}/models`;
        else nextPath = `${cleanPath}/v1beta/models`;
    } else {
        if (lowerPath.endsWith("/models")) nextPath = cleanPath;
        else if (lowerPath.endsWith("/v1")) nextPath = `${cleanPath}/models`;
        else nextPath = `${cleanPath}/v1/models`;
    }
    const requestUrl = new URL(`${parsed.origin}${nextPath}`);
    parsed.searchParams.forEach((value, key) => requestUrl.searchParams.set(key, value));
    const displayUrl = requestUrl.toString();
    if (apiFormat === "gemini") {
        requestUrl.searchParams.set("key", apiKey);
        if (!requestUrl.searchParams.has("pageSize")) requestUrl.searchParams.set("pageSize", "1000");
    }
    return { requestUrl, displayUrl };
}

function extractUpstreamErrorMessage(parsed: unknown, rawText: string): string {
    if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        const err = obj.error;
        if (typeof err === "string" && err.trim()) return err.trim().slice(0, 200);
        if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
            const msg = (err as { message: string }).message.trim();
            if (msg) return msg.slice(0, 200);
        }
        if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim().slice(0, 200);
        if (typeof obj.msg === "string" && obj.msg.trim()) return obj.msg.trim().slice(0, 200);
    }
    const trimmed = rawText.trim();
    if (trimmed && !trimmed.startsWith("<")) return trimmed.slice(0, 160);
    return "";
}

function formatUpstreamHttpError(status: number, detail: string): string {
    const suffix = detail ? `：${detail}` : "";
    if (status === 401) return `认证失败（HTTP 401）：API Key 无效或已过期${detail ? `（${detail}）` : ""}`;
    if (status === 403) return `无权访问（HTTP 403）：密钥权限不足或被上游拦截${detail ? `（${detail}）` : ""}`;
    if (status === 404) return `模型列表接口不存在（HTTP 404）：请确认协议类型与接口地址是否正确${detail ? `（${detail}）` : ""}`;
    if (status === 429) return `上游限流或额度不足（HTTP 429）${suffix}`;
    if (status >= 500) return `上游服务异常（HTTP ${status}）${suffix}`;
    return `拉取模型失败（HTTP ${status}）${suffix}`;
}

adminRoutes.post("/model-config/fetch-models", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req
        .json<{ baseUrl?: string; apiKey?: string; apiFormat?: string; channelId?: string }>()
        .catch(() => ({ baseUrl: "", apiKey: "", apiFormat: "openai", channelId: "" }));

    const rawBaseUrl = (body.baseUrl || "").trim();
    let apiKey = (body.apiKey || "").trim();
    const apiFormat: "openai" | "gemini" = body.apiFormat === "gemini" ? "gemini" : "openai";

    if (apiKey === MANAGED_KEY_PLACEHOLDER && body.channelId) {
        const stored = getGlobalModelConfig().config?.channels.find((ch) => ch.id === body.channelId);
        apiKey = stored?.apiKey?.trim() || "";
    }

    if (!rawBaseUrl || !apiKey) {
        return c.json({ ok: false, error: "请先填写接口地址和 API Key" }, 400);
    }

    let requestUrl: URL;
    let displayUrl: string;
    try {
        ({ requestUrl, displayUrl } = buildUpstreamModelsUrl(rawBaseUrl, apiFormat, apiKey));
    } catch {
        return c.json({ ok: false, error: "接口地址格式无效，请以 http:// 或 https:// 开头" }, 400);
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiFormat === "gemini") {
        headers["x-goog-api-key"] = apiKey;
    } else {
        headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, FETCH_MODELS_TIMEOUT_MS);
    const onClientAbort = () => controller.abort();
    c.req.raw.signal.addEventListener("abort", onClientAbort, { once: true });

    let upstreamRes: Response;
    let rawText = "";
    try {
        upstreamRes = await fetch(requestUrl, {
            method: "GET",
            headers,
            redirect: "follow",
            signal: controller.signal,
        });
        rawText = await upstreamRes.text();
    } catch (error) {
        if (timedOut) {
            return c.json({ ok: false, error: "请求上游超时（超过 20 秒），请检查接口地址或网络连通性" }, 502);
        }
        const err = error as { code?: string; message?: string; cause?: { code?: string; message?: string } };
        const code = err?.cause?.code || err?.code || "";
        if (code === "ENOTFOUND") {
            return c.json({ ok: false, error: `无法解析域名「${requestUrl.hostname}」，请检查接口地址拼写` }, 502);
        }
        if (code === "ECONNREFUSED") {
            return c.json({ ok: false, error: `无法连接到 ${requestUrl.host}（连接被拒绝），请确认上游服务已启动` }, 502);
        }
        if (code === "ECONNRESET" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
            return c.json({ ok: false, error: `连接上游 ${requestUrl.host} 中断或超时，请稍后重试` }, 502);
        }
        if (code.includes("CERT") || code.includes("TLS") || code.includes("SSL")) {
            return c.json({ ok: false, error: "上游 HTTPS 证书校验失败，请检查接口地址与证书配置" }, 502);
        }
        const reason = err?.cause?.message || err?.message || "网络不可达";
        return c.json({ ok: false, error: `无法连接上游接口：${reason}` }, 502);
    } finally {
        clearTimeout(timer);
        c.req.raw.signal.removeEventListener("abort", onClientAbort);
    }

    let parsed: unknown = null;
    if (rawText.trim()) {
        try {
            parsed = JSON.parse(rawText);
        } catch {
            parsed = null;
        }
    }

    if (!upstreamRes.ok) {
        const detail = extractUpstreamErrorMessage(parsed, rawText);
        return c.json({ ok: false, error: formatUpstreamHttpError(upstreamRes.status, detail) }, 502);
    }

    if (parsed === null) {
        return c.json({ ok: false, error: "上游返回的不是有效的 JSON 模型列表（可能地址填错或被防火墙拦截）" }, 502);
    }

    const seen = new Set<string>();
    if (apiFormat === "gemini") {
        const payload = parsed as { models?: unknown; error?: unknown };
        if (payload.error && !Array.isArray(payload.models)) {
            return c.json({ ok: false, error: `上游返回错误：${extractUpstreamErrorMessage(parsed, rawText) || "未知错误"}` }, 502);
        }
        const rawList = Array.isArray(payload.models) ? payload.models : [];
        for (const item of rawList) {
            const rawName = typeof item === "string" ? item : String((item as { name?: unknown; id?: unknown })?.name || (item as { id?: unknown })?.id || "");
            const clean = rawName.trim().replace(/^models\//, "");
            if (clean) seen.add(clean);
        }
    } else {
        const payload = parsed as { data?: unknown; error?: unknown };
        const rawList = Array.isArray(payload?.data) ? payload.data : Array.isArray(parsed) ? parsed : null;
        if (!rawList) {
            if (payload?.error) {
                return c.json({ ok: false, error: `上游返回错误：${extractUpstreamErrorMessage(parsed, rawText) || "未知错误"}` }, 502);
            }
            return c.json({ ok: false, error: "上游返回格式异常，未找到模型列表字段（data），请确认协议类型是否正确" }, 502);
        }
        for (const item of rawList) {
            const rawName = typeof item === "string" ? item : String((item as { id?: unknown; name?: unknown })?.id || (item as { name?: unknown })?.name || "");
            const clean = rawName.trim();
            if (clean) seen.add(clean);
        }
    }

    const models = [...seen].sort((a, b) => a.localeCompare(b));
    audit(admin.username, "admin_fetch_models", requestUrl.host, `format:${apiFormat};count:${models.length}`);
    return c.json({ ok: true, data: { models, endpoint: displayUrl } });
});

adminRoutes.get("/model-config", (c) => {
    const { config, initialized } = getGlobalModelConfig();
    return c.json({ ok: true, data: { config, initialized } });
});

adminRoutes.put("/model-config", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req.json<{ config?: Record<string, unknown> }>();
    if (!body.config || typeof body.config !== "object" || !Array.isArray(body.config.channels)) {
        return c.json({ ok: false, error: "invalid-config" }, 400);
    }
    const saved = saveGlobalModelConfig(body.config);
    // Keep admin's own config row aligned so legacy helpers also see the latest channels.
    const adminRow = db.prepare("SELECT data FROM configs WHERE user_id = ?").get(admin.id) as { data: string } | undefined;
    let adminPersonal: Record<string, unknown> = {};
    if (adminRow) {
        try {
            adminPersonal = JSON.parse(adminRow.data) as Record<string, unknown>;
        } catch {
            adminPersonal = {};
        }
    }
    const first = saved.channels[0];
    const mergedAdmin = {
        ...adminPersonal,
        channels: saved.channels,
        baseUrl: first?.baseUrl || "",
        apiKey: first?.apiKey || "",
        apiFormat: first?.apiFormat || "openai",
        imageModel: saved.imageModel,
        videoModel: saved.videoModel,
        textModel: saved.textModel,
        audioModel: saved.audioModel,
        model: saved.imageModel || saved.textModel || "",
    };
    db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).run(admin.id, JSON.stringify(mergedAdmin), saved.updatedAt);

    const modelCount = saved.channels.reduce((sum, ch) => sum + ch.models.length, 0);
    audit(admin.username, "admin_update_global_model_config", "global", `channels:${saved.channels.length};models:${modelCount}`);
    return c.json({ ok: true, data: { config: saved, initialized: true } });
});

adminRoutes.post("/users/:id/approve", (c) => {
    const target = db.prepare("SELECT id, username FROM users WHERE id = ?").get(c.req.param("id")) as { id: string; username: string } | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    db.prepare("UPDATE users SET approval_status = 'approved', disabled = 0 WHERE id = ?").run(target.id);
    audit((c.get("user") as AuthUser).username, "admin_approve_user", target.username);
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/:id/reject", (c) => {
    const target = db.prepare("SELECT id, username, role FROM users WHERE id = ?").get(c.req.param("id")) as
        | { id: string; username: string; role: string }
        | undefined;
    if (!target) return c.json({ ok: false, error: "not-found" }, 404);
    if (target.role === "admin") return c.json({ ok: false, error: "last-admin" }, 409);
    db.prepare("UPDATE users SET approval_status = 'rejected', disabled = 1 WHERE id = ?").run(target.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(target.id);
    audit((c.get("user") as AuthUser).username, "admin_reject_user", target.username);
    return c.json({ ok: true, data: {} });
});

adminRoutes.post("/users/bulk", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req.json<{
        ids?: string[];
        action?: "approve" | "enable" | "disable" | "extend_days" | "set_expires" | "set_daily_limit";
        days?: number;
        expiresAt?: string | null;
        dailyAiLimit?: number | null;
    }>();
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0))] : [];
    if (!ids.length) return c.json({ ok: false, error: "empty-selection" }, 400);
    const action = body.action;
    if (!action) return c.json({ ok: false, error: "invalid-action" }, 400);

    let parsedExpires: string | null = null;
    if (action === "set_expires") {
        const parsed = parseExpiresAt(body.expiresAt);
        if (!parsed.ok) return c.json({ ok: false, error: "invalid-expires-at" }, 400);
        parsedExpires = parsed.value;
    }

    let parsedLimit: number | null = null;
    if (action === "set_daily_limit") {
        const parsed = parseUserDailyAiLimit(body.dailyAiLimit);
        if (!parsed.ok) return c.json({ ok: false, error: "invalid-daily-limit" }, 400);
        parsedLimit = parsed.value;
    }

    const days = action === "extend_days" ? Math.max(1, Math.min(3650, Math.floor(Number(body.days) || 0))) : 0;
    if (action === "extend_days" && days <= 0) return c.json({ ok: false, error: "invalid-days" }, 400);

    let affected = 0;
    const tx = db.transaction(() => {
        for (const id of ids) {
            const row = db
                .prepare("SELECT id, username, role, disabled, expires_at FROM users WHERE id = ?")
                .get(id) as { id: string; username: string; role: string; disabled: number; expires_at: string | null } | undefined;
            if (!row) continue;
            if (action === "approve") {
                db.prepare("UPDATE users SET approval_status = 'approved', disabled = 0 WHERE id = ?").run(id);
                affected += 1;
            } else if (action === "enable") {
                db.prepare("UPDATE users SET disabled = 0, approval_status = 'approved' WHERE id = ?").run(id);
                affected += 1;
            } else if (action === "disable") {
                if (row.role === "admin" && !row.disabled && !isUserExpired(row.expires_at) && activeAdminCount() <= 1) {
                    continue;
                }
                db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").run(id);
                db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
                affected += 1;
            } else if (action === "extend_days") {
                const baseMs = row.expires_at && new Date(row.expires_at).getTime() > Date.now() ? new Date(row.expires_at).getTime() : Date.now();
                const nextIso = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
                db.prepare("UPDATE users SET expires_at = ? WHERE id = ?").run(nextIso, id);
                affected += 1;
            } else if (action === "set_expires") {
                if (row.role === "admin" && parsedExpires && isUserExpired(parsedExpires) && activeAdminCount() <= 1) {
                    continue;
                }
                db.prepare("UPDATE users SET expires_at = ? WHERE id = ?").run(parsedExpires, id);
                affected += 1;
            } else if (action === "set_daily_limit") {
                db.prepare("UPDATE users SET daily_ai_limit = ? WHERE id = ?").run(parsedLimit, id);
                affected += 1;
            }
        }
    });
    tx();
    audit(admin.username, `admin_bulk_${action}`, `count:${affected}`, `requested:${ids.length}`);
    return c.json({ ok: true, data: { affected } });
});

adminRoutes.get("/registration-settings", (c) => {
    return c.json({
        ok: true,
        data: {
            settings: getRegistrationSettings(),
            legacyInviteCode: getSetting("invite_code") || "",
        },
    });
});

adminRoutes.put("/registration-settings", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req.json<{
        mode?: "closed" | "invite" | "open";
        requireApproval?: boolean;
        defaultTrialDays?: number;
        defaultDailyAiLimit?: number | null;
        maxPerIpPerHour?: number;
        welcomeNotice?: string;
    }>();
    const saved = saveRegistrationSettings(body);
    audit(admin.username, "admin_update_registration_settings", saved.mode, `approval:${saved.requireApproval};trial:${saved.defaultTrialDays}`);
    return c.json({ ok: true, data: { settings: saved } });
});

adminRoutes.get("/announcement", (c) => {
    return c.json({ ok: true, data: { announcement: getSiteAnnouncement() } });
});

adminRoutes.put("/announcement", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req.json<{ enabled?: boolean; text?: string; tone?: "info" | "warning" }>();
    const saved = saveSiteAnnouncement(body);
    audit(admin.username, "admin_update_announcement", saved.enabled ? "enabled" : "disabled", saved.text.slice(0, 60));
    return c.json({ ok: true, data: { announcement: saved } });
});

adminRoutes.get("/invite-codes", (c) => {
    const rows = db.prepare("SELECT * FROM invite_codes ORDER BY created_at DESC").all() as InviteCodeRow[];
    return c.json({ ok: true, data: { codes: rows.map(serializeInviteCode) } });
});

adminRoutes.post("/invite-codes", async (c) => {
    const admin = c.get("user") as AuthUser;
    const body = await c.req.json<{
        count?: number;
        customCode?: string;
        prefix?: string;
        note?: string;
        maxUses?: number;
        expiresAt?: string | null;
        trialDays?: number;
        dailyAiLimit?: number | null;
    }>();
    const note = normalizeNote(body.note);
    const maxUses = Math.max(0, Math.min(100000, Math.floor(Number(body.maxUses ?? 1) || 0)));
    const trialDays = Math.max(0, Math.min(3650, Math.floor(Number(body.trialDays ?? 0) || 0)));
    const parsedExp = parseExpiresAt(body.expiresAt);
    if (!parsedExp.ok) return c.json({ ok: false, error: "invalid-expires-at" }, 400);
    const parsedLimit = parseUserDailyAiLimit(body.dailyAiLimit);
    if (!parsedLimit.ok) return c.json({ ok: false, error: "invalid-daily-limit" }, 400);

    const created: InviteCodeRow[] = [];
    const nowIso = new Date().toISOString();
    const customCode = (body.customCode || "").trim().toUpperCase();

    if (customCode) {
        if (!/^[A-Z0-9_-]{3,32}$/.test(customCode)) return c.json({ ok: false, error: "invalid-code-format" }, 400);
        const exists = db.prepare("SELECT 1 FROM invite_codes WHERE code = ?").get(customCode);
        if (exists) return c.json({ ok: false, error: "code-already-exists" }, 409);
        const row: InviteCodeRow = {
            code: customCode,
            note,
            max_uses: maxUses,
            used_count: 0,
            expires_at: parsedExp.value,
            trial_days: trialDays,
            daily_ai_limit: parsedLimit.value,
            disabled: 0,
            created_by: admin.username,
            created_at: nowIso,
        };
        db.prepare(
            `INSERT INTO invite_codes (code, note, max_uses, used_count, expires_at, trial_days, daily_ai_limit, disabled, created_by, created_at)
             VALUES (?, ?, ?, 0, ?, ?, ?, 0, ?, ?)`,
        ).run(row.code, row.note, row.max_uses, row.expires_at, row.trial_days, row.daily_ai_limit, row.created_by, row.created_at);
        created.push(row);
    } else {
        const count = Math.max(1, Math.min(50, Math.floor(Number(body.count ?? 1) || 1)));
        const insertStmt = db.prepare(
            `INSERT INTO invite_codes (code, note, max_uses, used_count, expires_at, trial_days, daily_ai_limit, disabled, created_by, created_at)
             VALUES (?, ?, ?, 0, ?, ?, ?, 0, ?, ?)`,
        );
        const tx = db.transaction(() => {
            for (let i = 0; i < count; i += 1) {
                let code = generateInviteCode(body.prefix || "");
                let attempts = 0;
                while (db.prepare("SELECT 1 FROM invite_codes WHERE code = ?").get(code) && attempts < 10) {
                    code = generateInviteCode(body.prefix || "");
                    attempts += 1;
                }
                const row: InviteCodeRow = {
                    code,
                    note,
                    max_uses: maxUses,
                    used_count: 0,
                    expires_at: parsedExp.value,
                    trial_days: trialDays,
                    daily_ai_limit: parsedLimit.value,
                    disabled: 0,
                    created_by: admin.username,
                    created_at: nowIso,
                };
                insertStmt.run(row.code, row.note, row.max_uses, row.expires_at, row.trial_days, row.daily_ai_limit, row.created_by, row.created_at);
                created.push(row);
            }
        });
        tx();
    }

    audit(admin.username, "admin_create_invite_codes", `count:${created.length}`, note);
    return c.json({ ok: true, data: { codes: created.map(serializeInviteCode) } }, 201);
});

adminRoutes.patch("/invite-codes/:code", async (c) => {
    const admin = c.get("user") as AuthUser;
    const code = c.req.param("code");
    const existing = db.prepare("SELECT * FROM invite_codes WHERE code = ?").get(code) as InviteCodeRow | undefined;
    if (!existing) return c.json({ ok: false, error: "not-found" }, 404);
    const body = await c.req.json<{ disabled?: boolean; note?: string; maxUses?: number }>();
    const nextDisabled = body.disabled !== undefined ? (body.disabled ? 1 : 0) : existing.disabled;
    const nextNote = body.note !== undefined ? normalizeNote(body.note) : existing.note;
    const nextMaxUses =
        body.maxUses !== undefined ? Math.max(0, Math.min(100000, Math.floor(Number(body.maxUses) || 0))) : existing.max_uses;
    db.prepare("UPDATE invite_codes SET disabled = ?, note = ?, max_uses = ? WHERE code = ?").run(nextDisabled, nextNote, nextMaxUses, code);
    audit(admin.username, "admin_update_invite_code", code, `disabled:${nextDisabled}`);
    const updated = db.prepare("SELECT * FROM invite_codes WHERE code = ?").get(code) as InviteCodeRow;
    return c.json({ ok: true, data: { code: serializeInviteCode(updated) } });
});

adminRoutes.delete("/invite-codes/:code", (c) => {
    const admin = c.get("user") as AuthUser;
    const code = c.req.param("code");
    db.prepare("DELETE FROM invite_codes WHERE code = ?").run(code);
    audit(admin.username, "admin_delete_invite_code", code);
    return c.json({ ok: true, data: {} });
});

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

adminRoutes.get("/ai-limit", (c) => {
    return c.json({ ok: true, data: { dailyLimit: getGlobalDailyAiLimit(), dayKey: beijingDayKey() } });
});

adminRoutes.put("/ai-limit", async (c) => {
    const body = await c.req.json<{ dailyLimit?: number }>();
    const raw = Number(body.dailyLimit ?? 0);
    if (!Number.isFinite(raw) || raw < 0 || raw > 1_000_000) {
        return c.json({ ok: false, error: "invalid-daily-limit" }, 400);
    }
    const saved = setGlobalDailyAiLimit(raw);
    audit((c.get("user") as AuthUser).username, "admin_set_daily_ai_limit", "global", `limit:${saved}`);
    return c.json({ ok: true, data: { dailyLimit: saved, dayKey: beijingDayKey() } });
});

adminRoutes.get("/model-pricing", (c) => {
    return c.json({
        ok: true,
        data: {
            pricing: getModelPricingConfig(),
            knownModels: listKnownModels(),
        },
    });
});

adminRoutes.put("/model-pricing", async (c) => {
    const body = await c.req.json<{ currency?: string; items?: unknown[] }>();
    if (!body || !Array.isArray(body.items)) {
        return c.json({ ok: false, error: "invalid-pricing" }, 400);
    }
    const saved = saveModelPricingConfig(body);
    audit(
        (c.get("user") as AuthUser).username,
        "admin_update_model_pricing",
        "global",
        `currency:${saved.currency};models:${saved.items.length}`,
    );
    return c.json({
        ok: true,
        data: {
            pricing: saved,
            knownModels: listKnownModels(),
        },
    });
});

adminRoutes.get("/ai-usage", (c) => {
    const rangeParam = (c.req.query("range") || "7d").toLowerCase();
    const range = ["today", "7d", "30d", "all"].includes(rangeParam) ? rangeParam : "7d";
    const todayKey = beijingDayKey();
    const startDay =
        range === "today" ? todayKey : range === "7d" ? beijingDayKeyOffset(-6) : range === "30d" ? beijingDayKeyOffset(-29) : "";
    const whereClause = startDay ? "WHERE day_key >= ?" : "";
    const whereArgs = startDay ? [startDay] : [];
    const joinFilter = startDay ? "AND a.day_key >= ?" : "";
    const globalDailyLimit = getGlobalDailyAiLimit();
    const pricing = getModelPricingConfig();
    const priceMap = buildPriceMap(pricing);

    const summaryRow = db
        .prepare(
            `SELECT
                COUNT(*) AS totalRequests,
                COALESCE(SUM(CASE WHEN counted = 1 THEN 1 ELSE 0 END), 0) AS billableCalls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN 1 ELSE 0 END), 0) AS successCalls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status >= 400 THEN 1 ELSE 0 END), 0) AS failedCalls,
                COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
                COALESCE(SUM(completion_tokens), 0) AS completionTokens,
                COALESCE(SUM(total_tokens), 0) AS totalTokens,
                COALESCE(SUM(request_bytes), 0) AS requestBytes,
                COALESCE(SUM(response_bytes), 0) AS responseBytes,
                COUNT(DISTINCT CASE WHEN counted = 1 THEN user_id END) AS activeUsers
            FROM ai_usage ${whereClause}`,
        )
        .get(...whereArgs) as {
        totalRequests: number;
        billableCalls: number;
        successCalls: number;
        failedCalls: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
        activeUsers: number;
    };

    const todayCallsRow = db
        .prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE day_key = ? AND counted = 1 AND status < 400")
        .get(todayKey) as { n: number };

    // Calculate today's estimated cost grouped by model.
    const todayModelRows = db
        .prepare(
            `SELECT model,
                COUNT(*) AS successCalls,
                COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
                COALESCE(SUM(completion_tokens), 0) AS completionTokens,
                COALESCE(SUM(total_tokens), 0) AS totalTokens
             FROM ai_usage
             WHERE day_key = ? AND counted = 1 AND status < 400
             GROUP BY model`,
        )
        .all(todayKey) as Array<{ model: string; successCalls: number; promptTokens: number; completionTokens: number; totalTokens: number }>;
    let todayEstimatedCost = 0;
    for (const row of todayModelRows) {
        const est = estimateCostForModel(priceMap, row.model, row.successCalls, row.promptTokens, row.completionTokens, row.totalTokens);
        todayEstimatedCost += est.cost;
    }
    todayEstimatedCost = roundCurrency(todayEstimatedCost);

    // Day-level cost breakdown
    const dayModelRows = db
        .prepare(
            `SELECT day_key AS dayKey, model,
                COUNT(*) AS successCalls,
                COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
                COALESCE(SUM(completion_tokens), 0) AS completionTokens,
                COALESCE(SUM(total_tokens), 0) AS totalTokens
             FROM ai_usage
             ${whereClause ? `${whereClause} AND day_key != '' AND counted = 1 AND status < 400` : "WHERE day_key != '' AND counted = 1 AND status < 400"}
             GROUP BY day_key, model`,
        )
        .all(...whereArgs) as Array<{ dayKey: string; model: string; successCalls: number; promptTokens: number; completionTokens: number; totalTokens: number }>;
    const dayCostMap = new Map<string, { cost: number; pricedCalls: number; unpricedCalls: number }>();
    for (const row of dayModelRows) {
        const est = estimateCostForModel(priceMap, row.model, row.successCalls, row.promptTokens, row.completionTokens, row.totalTokens);
        const acc = dayCostMap.get(row.dayKey) || { cost: 0, pricedCalls: 0, unpricedCalls: 0 };
        acc.cost = roundCurrency(acc.cost + est.cost);
        if (est.priced) acc.pricedCalls += row.successCalls;
        else acc.unpricedCalls += row.successCalls;
        dayCostMap.set(row.dayKey, acc);
    }

    const byDayRaw = db
        .prepare(
            `SELECT
                day_key AS dayKey,
                COUNT(*) AS totalRequests,
                COALESCE(SUM(CASE WHEN counted = 1 THEN 1 ELSE 0 END), 0) AS calls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN 1 ELSE 0 END), 0) AS successCalls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status >= 400 THEN 1 ELSE 0 END), 0) AS failedCalls,
                COALESCE(SUM(total_tokens), 0) AS totalTokens,
                COALESCE(SUM(request_bytes), 0) AS requestBytes,
                COALESCE(SUM(response_bytes), 0) AS responseBytes
            FROM ai_usage
            ${whereClause ? `${whereClause} AND day_key != ''` : "WHERE day_key != ''"}
            GROUP BY day_key
            ORDER BY day_key DESC
            LIMIT 60`,
        )
        .all(...whereArgs) as Array<{
        dayKey: string;
        totalRequests: number;
        calls: number;
        successCalls: number;
        failedCalls: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
    }>;

    const byDay = byDayRaw.map((row) => {
        const cInfo = dayCostMap.get(row.dayKey) || { cost: 0, pricedCalls: 0, unpricedCalls: 0 };
        return {
            ...row,
            estimatedCost: cInfo.cost,
            pricedCalls: cInfo.pricedCalls,
            unpricedCalls: cInfo.unpricedCalls,
        };
    });

    const byModelRaw = db
        .prepare(
            `SELECT
                model AS rawModel,
                CASE WHEN model = '' THEN '(未细分模型 / 历史记录)' ELSE model END AS model,
                MAX(channel_name) AS channelName,
                MAX(capability) AS capability,
                COALESCE(SUM(CASE WHEN counted = 1 THEN 1 ELSE 0 END), 0) AS calls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN 1 ELSE 0 END), 0) AS successCalls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status >= 400 THEN 1 ELSE 0 END), 0) AS failedCalls,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN prompt_tokens ELSE 0 END), 0) AS promptTokens,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN completion_tokens ELSE 0 END), 0) AS completionTokens,
                COALESCE(SUM(CASE WHEN counted = 1 AND status < 400 THEN total_tokens ELSE 0 END), 0) AS totalTokens,
                COALESCE(SUM(request_bytes), 0) AS requestBytes,
                COALESCE(SUM(response_bytes), 0) AS responseBytes
            FROM ai_usage
            ${whereClause ? `${whereClause} AND counted = 1` : "WHERE counted = 1"}
            GROUP BY model
            ORDER BY calls DESC, totalTokens DESC
            LIMIT 50`,
        )
        .all(...whereArgs) as Array<{
        rawModel: string;
        model: string;
        channelName: string;
        capability: string;
        calls: number;
        successCalls: number;
        failedCalls: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
    }>;

    let rangeEstimatedCost = 0;
    let rangePricedCalls = 0;
    let rangeUnpricedCalls = 0;
    const byModel = byModelRaw.map(({ rawModel, ...rest }) => {
        const est = estimateCostForModel(priceMap, rawModel, rest.successCalls, rest.promptTokens, rest.completionTokens, rest.totalTokens);
        rangeEstimatedCost = roundCurrency(rangeEstimatedCost + est.cost);
        if (est.priced) rangePricedCalls += rest.successCalls;
        else rangeUnpricedCalls += rest.successCalls;
        return {
            ...rest,
            rawModel,
            priced: est.priced,
            estimatedCost: est.cost,
            priceEntry: est.entry,
        };
    });

    // Per-user cost breakdown
    const userModelRows = db
        .prepare(
            `SELECT user_id AS userId, model,
                COUNT(*) AS successCalls,
                COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
                COALESCE(SUM(completion_tokens), 0) AS completionTokens,
                COALESCE(SUM(total_tokens), 0) AS totalTokens
             FROM ai_usage
             ${whereClause ? `${whereClause} AND counted = 1 AND status < 400` : "WHERE counted = 1 AND status < 400"}
             GROUP BY user_id, model`,
        )
        .all(...whereArgs) as Array<{ userId: string; model: string; successCalls: number; promptTokens: number; completionTokens: number; totalTokens: number }>;
    const userCostMap = new Map<string, { cost: number; pricedCalls: number; unpricedCalls: number }>();
    for (const row of userModelRows) {
        const est = estimateCostForModel(priceMap, row.model, row.successCalls, row.promptTokens, row.completionTokens, row.totalTokens);
        const acc = userCostMap.get(row.userId) || { cost: 0, pricedCalls: 0, unpricedCalls: 0 };
        acc.cost = roundCurrency(acc.cost + est.cost);
        if (est.priced) acc.pricedCalls += row.successCalls;
        else acc.unpricedCalls += row.successCalls;
        userCostMap.set(row.userId, acc);
    }

    const perUserRows = db
        .prepare(
            `SELECT u.id, u.username, u.role, u.note, u.daily_ai_limit AS dailyAiLimit,
                COUNT(a.id) AS requests,
                COALESCE(SUM(CASE WHEN a.counted = 1 THEN 1 ELSE 0 END), 0) AS calls,
                COALESCE(SUM(CASE WHEN a.counted = 1 AND a.status < 400 THEN 1 ELSE 0 END), 0) AS successCalls,
                COALESCE(SUM(CASE WHEN a.status >= 400 THEN 1 ELSE 0 END), 0) AS failedRequests,
                COALESCE(SUM(a.prompt_tokens), 0) AS promptTokens,
                COALESCE(SUM(a.completion_tokens), 0) AS completionTokens,
                COALESCE(SUM(a.total_tokens), 0) AS totalTokens,
                COALESCE(SUM(a.request_bytes), 0) AS requestBytes,
                COALESCE(SUM(a.response_bytes), 0) AS responseBytes
            FROM users u
            LEFT JOIN ai_usage a ON a.user_id = u.id ${joinFilter}
            GROUP BY u.id
            ORDER BY calls DESC, requests DESC`,
        )
        .all(...whereArgs) as Array<{
        id: string;
        username: string;
        role: string;
        note: string;
        dailyAiLimit: number | null;
        requests: number;
        calls: number;
        successCalls: number;
        failedRequests: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
    }>;

    const todayByUser = new Map(
        (
            db
                .prepare("SELECT user_id, COUNT(*) AS n FROM ai_usage WHERE day_key = ? AND counted = 1 AND status < 400 GROUP BY user_id")
                .all(todayKey) as Array<{ user_id: string; n: number }>
        ).map((row) => [row.user_id, row.n]),
    );

    const topModelRows = db
        .prepare(
            `SELECT user_id, model, COUNT(*) AS n
             FROM ai_usage
             ${whereClause ? `${whereClause} AND counted = 1 AND model != ''` : "WHERE counted = 1 AND model != ''"}
             GROUP BY user_id, model
             ORDER BY n DESC`,
        )
        .all(...whereArgs) as Array<{ user_id: string; model: string; n: number }>;
    const topModelMap = new Map<string, string>();
    for (const row of topModelRows) {
        if (!topModelMap.has(row.user_id)) topModelMap.set(row.user_id, row.model);
    }

    const perUser = perUserRows.map((row) => {
        const resolved = resolveEffectiveLimit(row.role, row.dailyAiLimit, globalDailyLimit);
        const cInfo = userCostMap.get(row.id) || { cost: 0, pricedCalls: 0, unpricedCalls: 0 };
        return {
            ...row,
            todayCalls: todayByUser.get(row.id) || 0,
            effectiveDailyLimit: resolved.unlimited ? 0 : resolved.limit,
            limitSource: resolved.source,
            topModel: topModelMap.get(row.id) || "",
            estimatedCost: cInfo.cost,
            pricedCalls: cInfo.pricedCalls,
            unpricedCalls: cInfo.unpricedCalls,
        };
    });

    const byHost = db
        .prepare(
            `SELECT host, COUNT(*) AS requests,
                COALESCE(SUM(CASE WHEN counted = 1 THEN 1 ELSE 0 END), 0) AS calls,
                COALESCE(SUM(total_tokens), 0) AS totalTokens,
                COALESCE(SUM(request_bytes), 0) AS requestBytes,
                COALESCE(SUM(response_bytes), 0) AS responseBytes
            FROM ai_usage ${whereClause}
            GROUP BY host ORDER BY calls DESC, requests DESC LIMIT 20`,
        )
        .all(...whereArgs) as Array<{
        host: string;
        requests: number;
        calls: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
    }>;

    const totalSuccessForCoverage = rangePricedCalls + rangeUnpricedCalls;
    const pricingCoveragePct = totalSuccessForCoverage > 0 ? Math.round((rangePricedCalls / totalSuccessForCoverage) * 100) : 0;

    return c.json({
        ok: true,
        data: {
            range,
            dayKey: todayKey,
            globalDailyLimit,
            pricing,
            knownModels: listKnownModels(),
            summary: {
                ...summaryRow,
                todayCalls: todayCallsRow.n,
                estimatedCost: rangeEstimatedCost,
                todayEstimatedCost,
                pricedCalls: rangePricedCalls,
                unpricedCalls: rangeUnpricedCalls,
                pricingCoveragePct,
            },
            byDay,
            byModel,
            perUser,
            byHost,
        },
    });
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
