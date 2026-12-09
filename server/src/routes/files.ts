import { Hono } from "hono";

import { db } from "../db";
import { readFileContent } from "../lib/file-store";
import type { AuthUser } from "../middleware/auth";

export const fileRoutes = new Hono<{ Variables: { user: AuthUser } }>();

fileRoutes.get("/:id", (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const row = db.prepare("SELECT size, mime FROM files WHERE id = ? AND user_id = ?").get(id, user.id) as
        | { size: number; mime: string }
        | undefined;
    if (!row) return c.json({ ok: false, error: "not-found" }, 404);
    const content = readFileContent(id);
    if (!content) return c.json({ ok: false, error: "not-found" }, 404);
    return c.body(content, 200, {
        "Content-Type": row.mime,
        "Content-Length": String(row.size),
        "Cache-Control": "private, max-age=31536000, immutable",
    });
});
