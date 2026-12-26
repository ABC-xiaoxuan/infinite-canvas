import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { db } from "../db";

const filesDir = resolve(process.env.DATA_DIR || "data", "files");
if (!existsSync(filesDir)) mkdirSync(filesDir, { recursive: true });

export function fileDirFor(id: string) {
    return resolve(filesDir, id.slice(0, 2), id.slice(2, 4));
}

export function filePathFor(id: string) {
    return resolve(fileDirFor(id), id);
}

export function writeFileContent(buffer: Buffer) {
    const id = createHash("sha256").update(buffer).digest("hex");
    const dir = fileDirFor(id);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const path = filePathFor(id);
    if (!existsSync(path)) writeFileSync(path, buffer);
    return { id, path, size: buffer.length };
}

export function readFileContent(id: string) {
    const row = db.prepare("SELECT path FROM files WHERE id = ? LIMIT 1").get(id) as { path: string } | undefined;
    if (!row || !existsSync(row.path)) return null;
    return readFileSync(row.path);
}

/** Remove a user's file ownership if no active asset/canvas references it; unlink blob on disk only when zero users hold it. */
export function deleteFileIfUnreferenced(id: string, userId?: string) {
    const like = `%${id}%`;
    if (userId) {
        const assetRef = db
            .prepare("SELECT 1 FROM assets WHERE user_id = ? AND deleted_at IS NULL AND data LIKE ? LIMIT 1")
            .get(userId, like);
        if (assetRef) return;
        const canvasRef = db
            .prepare("SELECT 1 FROM canvas_projects WHERE user_id = ? AND deleted_at IS NULL AND data LIKE ? LIMIT 1")
            .get(userId, like);
        if (canvasRef) return;
        const row = db.prepare("SELECT path FROM files WHERE id = ? AND user_id = ?").get(id, userId) as { path: string } | undefined;
        if (!row) return;
        db.prepare("DELETE FROM files WHERE id = ? AND user_id = ?").run(id, userId);
        const remaining = db.prepare("SELECT 1 FROM files WHERE id = ? LIMIT 1").get(id);
        if (!remaining) {
            try {
                unlinkSync(row.path);
            } catch {
                // File already gone on disk.
            }
        }
        return;
    }

    const ref = db.prepare("SELECT 1 FROM assets WHERE deleted_at IS NULL AND data LIKE ? LIMIT 1").get(like);
    if (ref) return;
    const row = db.prepare("SELECT path FROM files WHERE id = ? LIMIT 1").get(id) as { path: string } | undefined;
    if (!row) return;
    db.prepare("DELETE FROM files WHERE id = ?").run(id);
    try {
        unlinkSync(row.path);
    } catch {
        // File already gone: the DB row removal is enough.
    }
}
