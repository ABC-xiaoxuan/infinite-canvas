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
    const row = db.prepare("SELECT path FROM files WHERE id = ?").get(id) as { path: string } | undefined;
    if (!row || !existsSync(row.path)) return null;
    return readFileSync(row.path);
}

/** Remove a stored file only when no asset row references it anymore. */
export function deleteFileIfUnreferenced(id: string) {
    const ref = db.prepare("SELECT 1 FROM assets WHERE json_extract(data, '$.files.' || ?) IS NOT NULL LIMIT 1").get(id);
    if (ref) return;
    const row = db.prepare("SELECT path FROM files WHERE id = ?").get(id) as { path: string } | undefined;
    if (!row) return;
    db.prepare("DELETE FROM files WHERE id = ?").run(id);
    try {
        unlinkSync(row.path);
    } catch {
        // File already gone: the DB row removal is enough.
    }
}
