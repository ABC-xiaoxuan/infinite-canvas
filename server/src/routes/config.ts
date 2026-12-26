import { Hono } from "hono";

import { db } from "../db";
import { buildEffectiveUserConfig, pickMemberPreferences, saveGlobalModelConfig } from "../lib/global-config";
import type { AuthUser } from "../middleware/auth";

export const configRoutes = new Hono<{ Variables: { user: AuthUser } }>();

/** Get the caller's effective AiConfig JSON (global channels masked for non-admin members). */
configRoutes.get("/", (c) => {
    const user = c.get("user");
    const row = db.prepare("SELECT data, updated_at FROM configs WHERE user_id = ?").get(user.id) as
        | { data: string; updated_at: string }
        | undefined;
    let stored: Record<string, unknown> | null = null;
    if (row) {
        try {
            stored = JSON.parse(row.data) as Record<string, unknown>;
        } catch {
            stored = null;
        }
    }
    const result = buildEffectiveUserConfig(user, stored, row?.updated_at || null);
    return c.json({ ok: true, data: result });
});

/** Save user preferences; non-admin members can never overwrite shared channels or keys. */
configRoutes.put("/", async (c) => {
    const user = c.get("user");
    const body = await c.req.json<{ config?: unknown }>();
    if (!body.config || typeof body.config !== "object") return c.json({ ok: false, error: "invalid-config" }, 400);
    const updatedAt = new Date().toISOString();
    const rawConfig = body.config as Record<string, unknown>;

    if (user.role !== "admin") {
        const prefs = pickMemberPreferences(rawConfig);
        db.prepare(
            `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
        ).run(user.id, JSON.stringify(prefs), updatedAt);
        return c.json({ ok: true, data: { updatedAt } });
    }

    db.prepare(
        `INSERT INTO configs (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).run(user.id, JSON.stringify(rawConfig), updatedAt);

    // Keep global shared model config in sync when admin edits channels/default models from the top config dialog.
    if (Array.isArray(rawConfig.channels)) {
        saveGlobalModelConfig(rawConfig);
    }

    return c.json({ ok: true, data: { updatedAt } });
});
