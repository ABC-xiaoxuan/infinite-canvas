import { Hono } from "hono";

import { db } from "../db";
import { deleteFileIfUnreferenced, readFileContent, writeFileContent } from "../lib/file-store";
import { userFileBytes, userFileQuota } from "../lib/store";
import type { AuthUser } from "../middleware/auth";

export const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 100);

export const assetRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type AssetRow = { id: string; data: string; updated_at: string; deleted_at: string | null };

function listAssets(userId: string) {
    const rows = db.prepare("SELECT id, data, updated_at, deleted_at FROM assets WHERE user_id = ?").all(userId) as AssetRow[];
    return rows.map((row) => ({ id: row.id, data: JSON.parse(row.data), updatedAt: row.updated_at, deletedAt: row.deleted_at }));
}

assetRoutes.get("/", (c) => {
    const user = c.get("user");
    return c.json({ ok: true, data: { assets: listAssets(user.id) } });
});

assetRoutes.put("/:id", async (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const body = await c.req.json<{ asset?: unknown }>();
    if (!body.asset || typeof body.asset !== "object") return c.json({ ok: false, error: "invalid-asset" }, 400);
    const updatedAt = new Date().toISOString();
    db.prepare(
        `INSERT INTO assets (id, user_id, data, updated_at, deleted_at) VALUES (?, ?, ?, ?, NULL)
         ON CONFLICT(id, user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, deleted_at = NULL`,
    ).run(id, user.id, JSON.stringify(body.asset), updatedAt);
    return c.json({ ok: true, data: { updatedAt } });
});

assetRoutes.delete("/:id", (c) => {
    const user = c.get("user");
    const id = c.req.param("id");
    const row = db.prepare("SELECT data FROM assets WHERE id = ? AND user_id = ?").get(id, user.id) as { data: string } | undefined;
    db.prepare("UPDATE assets SET deleted_at = ? WHERE id = ? AND user_id = ?").run(new Date().toISOString(), id, user.id);
    if (row) {
        const fileIds = Object.values((JSON.parse(row.data).files as Record<string, string>) || {}) as string[];
        for (const fileId of fileIds) deleteFileIfUnreferenced(fileId, user.id);
    }
    return c.json({ ok: true, data: {} });
});

/** Upload one binary blob; returns the content-addressed file id. */
assetRoutes.post("/files", async (c) => {
    const user = c.get("user");
    const buffer = Buffer.from(await c.req.arrayBuffer());
    if (buffer.length > MAX_UPLOAD_MB * 1024 * 1024) return c.json({ ok: false, error: "file-too-large" }, 413);
    const quota = userFileQuota();
    if (quota > 0 && userFileBytes(user.id) + buffer.length > quota) {
        return c.json({ ok: false, error: "quota-exceeded" }, 413);
    }
    const stored = writeFileContent(buffer);
    const mime = c.req.header("content-type") || "application/octet-stream";
    db.prepare(
        `INSERT INTO files (id, user_id, size, mime, path, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id, user_id) DO UPDATE SET size = excluded.size, mime = excluded.mime, path = excluded.path`,
    ).run(stored.id, user.id, stored.size, mime, stored.path, new Date().toISOString());
    return c.json({ ok: true, data: { fileId: stored.id, size: stored.size } }, 201);
});
