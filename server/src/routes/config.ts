import { Hono } from "hono";

import { db } from "../db";
import type { AuthUser } from "../middleware/auth";

export const configRoutes = new Hono<{ Variables: { user: AuthUser } }>();

/** Get the caller's full AiConfig JSON; empty data when never saved. */
configRoutes.get("/", (c) => {
    const user = c.get("user");
    const row = db.prepare("SELECT data, updated_at FROM configs WHERE user_id = ?").get(user.id) as
        | { data: string; updated_at: string }
        | undefined;
    return c.json({ ok: true, data: row ? { config: JSON.parse(row.data), updatedAt: row.updated_at } : { config: null, updatedAt: null } });
});

/** Overwrite the caller's AiConfig wholesale (last-write-wins). */
configRoutes.put("/", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ config?: unknown }>();
    if (!body.config || typeof body.config !== "object") return c.json({ ok: false, error: "invalid-config" }, 400);
    const updatedAt = new Date().toISOString();
    db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).run(user.id, JSON.stringify(body.config), updatedAt);
    return c.json({ ok: true, data: { updatedAt } });
});
