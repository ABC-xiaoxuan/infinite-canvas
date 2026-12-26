import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

import { db, pruneExpiredSessions } from "../db";
import { hashPassword, hashToken, newSessionToken, verifyPassword } from "../lib/hash";
import {
    checkRegisterRateLimit,
    getRegistrationSettings,
    getSiteAnnouncement,
    validateAndConsumeInviteCode,
} from "../lib/registration";
import { audit } from "../lib/store";
import { getUserQuotaStatus } from "../lib/usage-quota";
import { SESSION_COOKIE, isUserExpired, sessionUser, type AuthUser } from "../middleware/auth";

const SESSION_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS || 30);

function sessionExpiry() {
    return new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

function issueSession(c: Context, userId: string) {
    const token = newSessionToken();
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(
        hashToken(token),
        userId,
        sessionExpiry(),
        new Date().toISOString(),
    );
    setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: SESSION_TTL_DAYS * 24 * 60 * 60,
    });
}

type UserRow = { id: string; username: string; role: string };
function publicUser(row: UserRow) {
    return { id: row.id, username: row.username, role: row.role };
}

function clientIp(c: Context): string {
    const forwarded = c.req.header("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim();
    return c.req.header("x-real-ip")?.trim() || "unknown";
}

/** Login failure rate limit: max 10 per username per minute. */
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
function loginAllowed(key: string) {
    const now = Date.now();
    const entry = loginAttempts.get(key);
    if (!entry || entry.resetAt < now) {
        loginAttempts.set(key, { count: 1, resetAt: now + 60_000 });
        return true;
    }
    entry.count += 1;
    return entry.count <= 10;
}

export const authRoutes = new Hono<{ Variables: { user: AuthUser } }>();

/** Public boot status: admin setup check, registration settings, and optional site announcement. */
authRoutes.get("/status", (c) => {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    const reg = getRegistrationSettings();
    const announcement = getSiteAnnouncement();
    return c.json({
        ok: true,
        data: {
            needsSetup: count === 0,
            registrationOpen: reg.mode !== "closed",
            registrationMode: reg.mode,
            requireApproval: reg.requireApproval,
            welcomeNotice: reg.welcomeNotice,
            announcement: announcement.enabled && announcement.text ? announcement : null,
        },
    });
});

authRoutes.post("/setup", async (c) => {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    if (count > 0) return c.json({ ok: false, error: "already-initialized" }, 409);
    const body = await c.req.json<{ username?: string; password?: string }>();
    const username = body.username?.trim() || "";
    const password = body.password || "";
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    db.prepare(
        "INSERT INTO users (id, username, password_hash, role, approval_status, register_source, created_at) VALUES (?, ?, ?, 'admin', 'approved', 'setup', ?)",
    ).run(crypto.randomUUID(), username, hashPassword(password), new Date().toISOString());
    return c.json({ ok: true, data: {} }, 201);
});

authRoutes.post("/register", async (c) => {
    const settings = getRegistrationSettings();
    if (settings.mode === "closed") return c.json({ ok: false, error: "registration-closed" }, 403);

    const body = await c.req.json<{ username?: string; password?: string; inviteCode?: string }>();
    const username = body.username?.trim() || "";
    const password = body.password || "";
    const suppliedCode = (body.inviteCode || "").trim();

    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);

    const ip = clientIp(c);
    if (!checkRegisterRateLimit(ip, settings.maxPerIpPerHour)) {
        return c.json({ ok: false, error: "too-many-registrations" }, 429);
    }

    const exists = db.prepare("SELECT 1 FROM users WHERE username = ?").get(username);
    if (exists) return c.json({ ok: false, error: "username-taken" }, 409);

    if (settings.mode === "invite" && !suppliedCode) {
        return c.json({ ok: false, error: "invalid-invite-code" }, 403);
    }

    let registerSource = "self";
    let trialDays = settings.defaultTrialDays;
    let dailyAiLimit = settings.defaultDailyAiLimit;

    const approvalStatus = settings.requireApproval ? "pending" : "approved";
    const now = Date.now();
    const createdAt = new Date(now).toISOString();

    const runRegister = db.transaction(() => {
        if (settings.mode === "invite" || suppliedCode) {
            const consumed = validateAndConsumeInviteCode(suppliedCode);
            if (!consumed.ok) {
                return consumed;
            }
            registerSource = consumed.source;
            if (consumed.trialDays > 0) trialDays = consumed.trialDays;
            if (consumed.dailyAiLimit !== null) dailyAiLimit = consumed.dailyAiLimit;
        }

        const expiresAt = trialDays > 0 ? new Date(now + trialDays * 24 * 60 * 60 * 1000).toISOString() : null;
        db.prepare(
            `INSERT INTO users (id, username, password_hash, role, disabled, note, expires_at, daily_ai_limit, approval_status, register_source, created_at)
             VALUES (?, ?, ?, 'user', 0, '', ?, ?, ?, ?, ?)`,
        ).run(crypto.randomUUID(), username, hashPassword(password), expiresAt, dailyAiLimit, approvalStatus, registerSource, createdAt);
        return { ok: true as const };
    });

    const result = runRegister();
    if (!result.ok) {
        return c.json({ ok: false, error: result.error }, 403);
    }

    audit(username, "register", username, `source:${registerSource};status:${approvalStatus}`);
    return c.json({ ok: true, data: { status: approvalStatus } }, 201);
});

authRoutes.post("/login", async (c) => {
    pruneExpiredSessions();
    const body = await c.req.json<{ username?: string; password?: string }>();
    const username = body.username?.trim() || "";
    if (!loginAllowed(username)) return c.json({ ok: false, error: "too-many-attempts" }, 429);
    const row = db
        .prepare("SELECT id, username, role, password_hash, disabled, expires_at, approval_status FROM users WHERE username = ?")
        .get(username) as
        | (UserRow & { password_hash: string; disabled: number; expires_at: string | null; approval_status: string })
        | undefined;
    if (!row || !verifyPassword(body.password || "", row.password_hash)) {
        audit(username, "login_failed", username);
        return c.json({ ok: false, error: "invalid-credentials" }, 401);
    }
    if (row.approval_status === "pending") {
        audit(username, "login_pending", username);
        return c.json({ ok: false, error: "account-pending" }, 403);
    }
    if (row.approval_status === "rejected") {
        audit(username, "login_rejected", username);
        return c.json({ ok: false, error: "account-rejected" }, 403);
    }
    if (row.disabled) {
        audit(username, "login_disabled", username);
        return c.json({ ok: false, error: "account-disabled" }, 401);
    }
    if (isUserExpired(row.expires_at)) {
        audit(username, "login_expired", username);
        return c.json({ ok: false, error: "account-expired" }, 401);
    }
    db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
    issueSession(c, row.id);
    audit(row.username, "login_success", row.username);
    return c.json({ ok: true, data: { user: publicUser(row) } });
});

authRoutes.post("/change-password", async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const user = sessionUser(token);
    if (!user || !token) return c.json({ ok: false, error: "unauthorized" }, 401);
    const body = await c.req.json<{ currentPassword?: string; newPassword?: string }>();
    const currentPassword = body.currentPassword || "";
    const newPassword = body.newPassword || "";
    if (newPassword.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
        return c.json({ ok: false, error: "invalid-current-password" }, 400);
    }
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(newPassword), user.id);
    // Invalidate other sessions while keeping the current device signed in.
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(user.id, hashToken(token));
    audit(user.username, "change_password", user.username);
    return c.json({ ok: true, data: {} });
});

authRoutes.post("/logout", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true, data: {} });
});

authRoutes.get("/me", (c) => {
    const user = sessionUser(getCookie(c, SESSION_COOKIE));
    return c.json({
        ok: true,
        data: {
            user: user ? { id: user.id, username: user.username, role: user.role } : null,
            quota: user ? getUserQuotaStatus(user) : null,
        },
    });
});

authRoutes.get("/quota", (c) => {
    const user = sessionUser(getCookie(c, SESSION_COOKIE));
    if (!user) return c.json({ ok: false, error: "unauthorized" }, 401);
    return c.json({ ok: true, data: { quota: getUserQuotaStatus(user) } });
});
