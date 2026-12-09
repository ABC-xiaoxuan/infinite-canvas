import { Hono } from "hono";

import { db } from "../db";
import type { AuthUser } from "../middleware/auth";

export const canvasRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type ProjectRow = { id: string; title: string; data: string; updated_at: string; deleted_at: string | null };

function listProjects(userId: string) {
    const rows = db.prepare("SELECT id, title, data, updated_at, deleted_at FROM canvas_projects WHERE user_id = ?").all(userId) as ProjectRow[];
    return rows.map((row) => ({
        id: row.id,
        title: row.title,
        data: JSON.parse(row.data),
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
    }));
}

canvasRoutes.get("/projects", (c) => {
    const user = c.get("user");
    return c.json({ ok: true, data: { projects: listProjects(user.id) } });
});

canvasRoutes.put("/projects/:id", async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const body = await c.req.json<{ project?: { title?: string; data?: unknown } }>();
    if (!body.project || typeof body.project !== "object") return c.json({ ok: false, error: "invalid-project" }, 400);
    const title = body.project.title || "";
    const data = JSON.stringify(body.project.data ?? {});
    const updatedAt = new Date().toISOString();
    db.prepare(
        `INSERT INTO canvas_projects (id, user_id, title, data, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id, user_id) DO UPDATE SET title = excluded.title, data = excluded.data, updated_at = excluded.updated_at, deleted_at = NULL`,
    ).run(id, user.id, title, data, updatedAt);
    return c.json({ ok: true, data: { updatedAt } });
});

canvasRoutes.delete("/projects/:id", (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    db.prepare("UPDATE canvas_projects SET deleted_at = ? WHERE id = ? AND user_id = ?").run(new Date().toISOString(), id, user.id);
    return c.json({ ok: true, data: {} });
});
