import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { Hono } from "hono";

import type { AuthUser } from "../middleware/auth";

export const ecomRoutes = new Hono<{ Variables: { user: AuthUser } }>();

type SuiteIndexRow = {
    id: string;
    name: string;
    l1: string;
    l2: string;
    leaf: string;
    description: string;
    shot_count: number;
};

type CategoryRow = { l1: string; l2: string; count: number };

const DEFAULT_DB_PATH = path.resolve(__dirname, "../../assets/builtin-suites.db");

let suitesDb: Database.Database | null | undefined;

function getSuitesDb() {
    if (suitesDb !== undefined) return suitesDb;
    const dbPath = process.env.ECOM_SUITES_DB_PATH || DEFAULT_DB_PATH;
    if (!fs.existsSync(dbPath)) {
        suitesDb = null;
        return null;
    }
    suitesDb = new Database(dbPath, { readonly: true, fileMustExist: true });
    return suitesDb;
}

ecomRoutes.get("/suites", (c) => {
    const db = getSuitesDb();
    if (!db) return c.json({ ok: true, data: { total: 0, categories: [], items: [] } });

    const q = (c.req.query("q") || "").trim();
    const l1 = (c.req.query("l1") || "").trim();
    const l2 = (c.req.query("l2") || "").trim();
    const limit = Math.min(Math.max(Number(c.req.query("limit") || 48), 1), 100);
    const offset = Math.max(Number(c.req.query("offset") || 0), 0);

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (l1) {
        conditions.push("l1 = ?");
        params.push(l1);
    }
    if (l2) {
        conditions.push("l2 = ?");
        params.push(l2);
    }
    if (q) {
        const terms = q.split(/\s+/).filter(Boolean).slice(0, 5);
        for (const term of terms) {
            conditions.push("(name LIKE ? OR description LIKE ? OR leaf LIKE ? OR keywords LIKE ? OR l1 LIKE ? OR l2 LIKE ?)");
            const like = `%${term}%`;
            params.push(like, like, like, like, like, like);
        }
    }

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const totalRow = db.prepare(`SELECT COUNT(*) AS total FROM suites ${where}`).get(...params) as { total: number };
    const rows = db
        .prepare(`SELECT id, name, l1, l2, leaf, description, shot_count FROM suites ${where} ORDER BY id ASC LIMIT ? OFFSET ?`)
        .all(...params, limit, offset) as SuiteIndexRow[];
    const categoryRows = db.prepare("SELECT l1, l2, COUNT(*) AS count FROM suites GROUP BY l1, l2 ORDER BY l1, l2").all() as CategoryRow[];

    const categoryMap = new Map<string, { l1: string; count: number; children: Array<{ l2: string; count: number }> }>();
    for (const row of categoryRows) {
        const entry = categoryMap.get(row.l1) || { l1: row.l1, count: 0, children: [] };
        entry.count += row.count;
        entry.children.push({ l2: row.l2, count: row.count });
        categoryMap.set(row.l1, entry);
    }

    return c.json({
        ok: true,
        data: {
            total: totalRow.total,
            categories: [...categoryMap.values()],
            items: rows.map((row) => ({
                id: row.id,
                name: row.name,
                l1: row.l1,
                l2: row.l2,
                leaf: row.leaf,
                description: row.description,
                shotCount: row.shot_count,
            })),
        },
    });
});

ecomRoutes.get("/suites/:id", (c) => {
    const db = getSuitesDb();
    if (!db) return c.json({ ok: false, error: "suites-db-missing" }, 404);
    const id = c.req.param("id");
    const row = db.prepare("SELECT data FROM suites WHERE id = ?").get(id) as { data: string } | undefined;
    if (!row) return c.json({ ok: false, error: "suite-not-found" }, 404);
    return c.json({ ok: true, data: { suite: JSON.parse(row.data) } });
});
