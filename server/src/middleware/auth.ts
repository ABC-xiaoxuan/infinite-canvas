import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";

import { db } from "../db";
import { hashToken } from "../lib/hash";

export const SESSION_COOKIE = "canvas_session";

export type AuthUser = { id: string; username: string; role: string };

export function sessionUser(token: string | undefined): AuthUser | null {
    if (!token) return null;
    const row = db
        .prepare(
            `SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id
             WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0`,
        )
        .get(hashToken(token), new Date().toISOString()) as AuthUser | undefined;
    return row || null;
}

/** Require a signed-in user; sets c.set("user") on success. */
export async function requireAuth(c: Context, next: Next) {
    const user = sessionUser(getCookie(c, SESSION_COOKIE));
    if (!user) return c.json({ ok: false, error: "unauthorized" }, 401);
    c.set("user", user);
    await next();
}

/** Require a signed-in admin; sets c.set("user") on success. */
export async function requireAdmin(c: Context, next: Next) {
    const user = sessionUser(getCookie(c, SESSION_COOKIE));
    if (!user) return c.json({ ok: false, error: "unauthorized" }, 401);
    if (user.role !== "admin") return c.json({ ok: false, error: "forbidden" }, 403);
    c.set("user", user);
    await next();
}
