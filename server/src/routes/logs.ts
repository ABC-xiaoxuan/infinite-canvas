import { Hono } from "hono";

import { db } from "../db";
import type { AuthUser } from "../middleware/auth";

export const logRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type LogRow = { id: string; data: string; updated_at: string; deleted_at: string | null };

function listLogs(userId: string, domain: string) {
    const rows = db.prepare("SELECT id, data, updated_at, deleted_at FROM generation_logs WHERE user_id = ? AND domain = ?").all(userId, domain) as LogRow[];
    return rows.map((row) => ({ id: row.id, data: JSON.parse(row.data), updatedAt: row.updated_at, deletedAt: row.deleted_at }));
}

logRoutes.get("/:domain", (c) => {
    const user = c.get("user");
    const domain = c.req.param("domain");
    if (domain !== "image" && domain !== "video") return c.json({ ok: false, error: "invalid-domain" }, 400);
    return c.json({ ok: true, data: { logs: listLogs(user.id, domain) } });
});

logRoutes.put("/:domain/:id", async (c) => {
    const user = c.get("user");
    const domain = c.req.param("domain");
    if (domain !== "image" && domain !== "video") return c.json({ ok: false, error: "invalid-domain" }, 400);
    const id = c.req.param("id");
    const body = await c.req.json<{ log?: unknown }>();
    if (!body.log || typeof body.log !== "object") return c.json({ ok: false, error: "invalid-log" }, 400);
    const updatedAt = new Date().toISOString();
    db.prepare(
        `INSERT INTO generation_logs (id, user_id, domain, data, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id, user_id, domain) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted_at = NULL`,
    ).run(id, user.id, domain, JSON.stringify(body.log), updatedAt);
    return c.json({ ok: true, data: { updatedAt } });
});

logRoutes.delete("/:domain/:id", (c) => {
    const user = c.get("user");
    const domain = c.req.param("domain");
    if (domain !== "image" && domain !== "video") return c.json({ ok: false, error: "invalid-domain" }, 400);
    db.prepare("UPDATE generation_logs SET deleted_at = ? WHERE id = ? AND user_id = ? AND domain = ?").run(
        new Date().toISOString(),
        c.req.param("id"),
        user.id,
        domain,
    );
    return c.json({ ok: true, data: {} });
});
