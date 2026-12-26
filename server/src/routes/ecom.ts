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
    keywords: string;
    shot_count: number;
    data: string;
};

type CategoryRow = { l1: string; l2: string; count: number };

type PaletteColor = { name: string; hex: string };
type ShotPreview = { displayName: string; shotRole: string; aspectRatio?: string };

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

function normalizeTone(raw: unknown): "warm" | "cool" | "neutral" {
    const text = typeof raw === "string" ? raw.toLowerCase() : "";
    const hasWarm = text.includes("warm") || text.includes("暖");
    const hasCool = text.includes("cool") || text.includes("icy") || text.includes("冷");
    if (hasWarm && !hasCool) return "warm";
    if (hasCool && !hasWarm) return "cool";
    return "neutral";
}

function extractCardVisuals(rawJson: string, fallbackKeywords: string): {
    palette: PaletteColor[];
    styleDirection: string;
    tone: "warm" | "cool" | "neutral";
    shotPreview: ShotPreview[];
    keywords: string[];
} {
    try {
        const parsed = JSON.parse(rawJson) as {
            category?: { leafKeywords?: string[] };
            styleLock?: {
                direction?: string;
                temperature?: string;
                palette?: Array<{ name?: string; hex?: string }>;
            };
            shots?: Array<{ displayName?: string; shotRole?: string; aspectRatio?: string }>;
        };
        const palette: PaletteColor[] = Array.isArray(parsed.styleLock?.palette)
            ? parsed.styleLock!.palette
                  .filter((p): p is { name?: string; hex: string } => typeof p?.hex === "string" && /^#[0-9a-fA-F]{3,8}$/.test(p.hex.trim()))
                  .slice(0, 4)
                  .map((p) => ({ name: String(p.name || "").trim(), hex: p.hex.trim() }))
            : [];
        const shotPreview: ShotPreview[] = Array.isArray(parsed.shots)
            ? parsed.shots.slice(0, 6).map((shot) => ({
                  displayName: String(shot.displayName || "").trim(),
                  shotRole: String(shot.shotRole || "HERO"),
                  aspectRatio: typeof shot.aspectRatio === "string" ? shot.aspectRatio : undefined,
              }))
            : [];
        const leafKeywords = Array.isArray(parsed.category?.leafKeywords)
            ? parsed.category!.leafKeywords.filter((k): k is string => typeof k === "string" && k.trim().length > 0).slice(0, 4)
            : fallbackKeywords
                  .split(/[\s,，、]+/)
                  .filter(Boolean)
                  .slice(0, 4);
        return {
            palette,
            styleDirection: typeof parsed.styleLock?.direction === "string" ? parsed.styleLock.direction : "",
            tone: normalizeTone(parsed.styleLock?.temperature),
            shotPreview,
            keywords: leafKeywords,
        };
    } catch {
        return {
            palette: [],
            styleDirection: "",
            tone: "neutral",
            shotPreview: [],
            keywords: fallbackKeywords
                .split(/[\s,，、]+/)
                .filter(Boolean)
                .slice(0, 4),
        };
    }
}

ecomRoutes.get("/suites", (c) => {
    const db = getSuitesDb();
    if (!db) return c.json({ ok: true, data: { total: 0, categories: [], items: [] } });

    const q = (c.req.query("q") || "").trim();
    const l1 = (c.req.query("l1") || "").trim();
    const l2 = (c.req.query("l2") || "").trim();
    const sort = (c.req.query("sort") || "default").trim();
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

    const orderBy =
        sort === "shots_desc"
            ? "ORDER BY shot_count DESC, id ASC"
            : sort === "shots_asc"
              ? "ORDER BY shot_count ASC, id ASC"
              : "ORDER BY id ASC";

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const totalRow = db.prepare(`SELECT COUNT(*) AS total FROM suites ${where}`).get(...params) as { total: number };
    let rows: SuiteIndexRow[];
    if (sort === "featured" && !l1 && !l2 && !q && offset === 0) {
        const preferredL1 = ["护肤个护", "珠宝饰品", "家用电器", "女装", "美妆彩妆", "手机数码", "家居日用", "食品饮料", "母婴", "鞋靴", "宠物用品", "箱包"];
        const picked: SuiteIndexRow[] = [];
        const pickStmt = db.prepare(
            "SELECT id, name, l1, l2, leaf, description, keywords, shot_count, data FROM suites WHERE l1 = ? ORDER BY shot_count DESC, id ASC LIMIT 1",
        );
        for (const cat of preferredL1) {
            if (picked.length >= limit) break;
            const found = pickStmt.get(cat) as SuiteIndexRow | undefined;
            if (found) picked.push(found);
        }
        rows = picked.length > 0 ? picked : (db.prepare(`SELECT id, name, l1, l2, leaf, description, keywords, shot_count, data FROM suites ${where} ${orderBy} LIMIT ? OFFSET ?`).all(...params, limit, offset) as SuiteIndexRow[]);
    } else {
        rows = db
            .prepare(`SELECT id, name, l1, l2, leaf, description, keywords, shot_count, data FROM suites ${where} ${orderBy} LIMIT ? OFFSET ?`)
            .all(...params, limit, offset) as SuiteIndexRow[];
    }
    const categoryRows = db.prepare("SELECT l1, l2, COUNT(*) AS count FROM suites GROUP BY l1, l2 ORDER BY l1, l2").all() as CategoryRow[];

    const categoryMap = new Map<string, { l1: string; count: number; children: Array<{ l2: string; count: number }> }>();
    for (const row of categoryRows) {
        const entry = categoryMap.get(row.l1) || { l1: row.l1, count: 0, children: [] };
        entry.count += row.count;
        entry.children.push({ l2: row.l2, count: row.count });
        categoryMap.set(row.l1, entry);
    }

    const categories = [...categoryMap.values()].sort((a, b) => b.count - a.count);

    return c.json({
        ok: true,
        data: {
            total: totalRow.total,
            categories,
            items: rows.map((row) => {
                const visuals = extractCardVisuals(row.data, row.keywords || "");
                return {
                    id: row.id,
                    name: row.name,
                    l1: row.l1,
                    l2: row.l2,
                    leaf: row.leaf,
                    description: row.description,
                    shotCount: row.shot_count,
                    palette: visuals.palette,
                    styleDirection: visuals.styleDirection,
                    tone: visuals.tone,
                    shotPreview: visuals.shotPreview,
                    keywords: visuals.keywords,
                };
            }),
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
