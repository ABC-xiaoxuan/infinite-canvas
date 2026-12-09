import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

import { db } from "../db";

const BACKUP_KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 7));
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

function backupDir() {
    return resolve(process.env.DATA_DIR || "data", "backups");
}

/** Consistent online backup via VACUUM INTO; falls back with an error surfaced to the caller. */
export function runBackup() {
    const dir = backupDir();
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const target = resolve(dir, `app-${stamp}.db`);
    db.prepare("VACUUM INTO ?").run(target);
    pruneBackups(dir);
    return target;
}

function pruneBackups(dir: string) {
    const files = readdirSync(dir)
        .filter((name) => name.startsWith("app-") && name.endsWith(".db"))
        .map((name) => ({ name, path: resolve(dir, name), mtime: statSync(resolve(dir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(BACKUP_KEEP)) {
        try {
            unlinkSync(file.path);
        } catch {
            // Keep going; the next run will retry.
        }
    }
}

export function listBackups() {
    const dir = backupDir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
        .filter((name) => name.startsWith("app-") && name.endsWith(".db"))
        .map((name) => {
            const path = resolve(dir, name);
            return { name, size: statSync(path).size, createdAt: new Date(statSync(path).mtimeMs).toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function startBackupScheduler() {
    runBackup();
    setInterval(() => {
        try {
            runBackup();
        } catch (error) {
            console.error("[infinite-canvas-server] backup failed:", error);
        }
    }, BACKUP_INTERVAL_MS).unref();
}
