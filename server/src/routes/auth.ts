import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

import { db, pruneExpiredSessions } from "../db";
import { hashPassword, hashToken, newSessionToken, verifyPassword } from "../lib/hash";
import { audit, getSetting } from "../lib/store";
import { getUserQuotaStatus } from "../lib/usage-quota";
import { SESSION_COOKIE, isUserExpired, sessionUser, type AuthUser } from "../middleware/auth";

const SESSION_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS || 30);
const INVITE_CODE = process.env.INVITE_CODE || "";

/** Invite code: environment variable is the fallback default; the admin-managed value in app_settings wins. */
function inviteCode() {
    return getSetting("invite_code") || INVITE_CODE;
}

function registrationOpen() {
    return Boolean(inviteCode());
}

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

/** True when no user exists yet; the frontend shows the admin setup form instead of login. */
authRoutes.get("/status", (c) => {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    return c.json({ ok: true, data: { needsSetup: count === 0, registrationOpen: registrationOpen() } });
});

authRoutes.post("/setup", async (c) => {
    const count = (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
    if (count > 0) return c.json({ ok: false, error: "already-initialized" }, 409);
    const body = await c.req.json<{ username?: string; password?: string }>();
    const username = body.username?.trim() || "";
    const password = body.password || "";
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    db.prepare("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'admin', ?)").run(
        crypto.randomUUID(),
        username,
        hashPassword(password),
        new Date().toISOString(),
    );
    return c.json({ ok: true, data: {} }, 201);
});

authRoutes.post("/register", async (c) => {
    if (!registrationOpen()) return c.json({ ok: false, error: "registration-closed" }, 403);
    const body = await c.req.json<{ username?: string; password?: string; inviteCode?: string }>();
    if (body.inviteCode !== inviteCode()) return c.json({ ok: false, error: "invalid-invite-code" }, 403);
    const username = body.username?.trim() || "";
    const password = body.password || "";
    if (!/^[a-zA-Z0-9_-]{2,32}$/.test(username)) return c.json({ ok: false, error: "invalid-username" }, 400);
    if (password.length < 6) return c.json({ ok: false, error: "invalid-password" }, 400);
    const exists = db.prepare("SELECT 1 FROM users WHERE username = ?").get(username);
    if (exists) return c.json({ ok: false, error: "username-taken" }, 409);
    db.prepare("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, 'user', ?)").run(
        crypto.randomUUID(),
        username,
        hashPassword(password),
        new Date().toISOString(),
    );
    audit(username, "register", username);
    return c.json({ ok: true, data: {} }, 201);
});

authRoutes.post("/login", async (c) => {
    pruneExpiredSessions();
    const body = await c.req.json<{ username?: string; password?: string }>();
    const username = body.username?.trim() || "";
    if (!loginAllowed(username)) return c.json({ ok: false, error: "too-many-attempts" }, 429);
    const row = db.prepare("SELECT id, username, role, password_hash, disabled, expires_at FROM users WHERE username = ?").get(username) as
        | (UserRow & { password_hash: string; disabled: number; expires_at: string | null })
        | undefined;
    if (!row || row.disabled) {
        audit(username, row?.disabled ? "login_disabled" : "login_failed", username);
        return c.json({ ok: false, error: row?.disabled ? "account-disabled" : "invalid-credentials" }, 401);
    }
    if (isUserExpired(row.expires_at)) {
        audit(username, "login_expired", username);
        return c.json({ ok: false, error: "account-expired" }, 401);
    }
    if (!verifyPassword(body.password || "", row.password_hash)) {
        audit(username, "login_failed", username);
        return c.json({ ok: false, error: "invalid-credentials" }, 401);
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
