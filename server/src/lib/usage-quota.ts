import { db } from "../db";
import { deleteSetting, getSetting, setSetting } from "./store";
import type { AuthUser } from "../middleware/auth";

export const GLOBAL_DAILY_AI_LIMIT_KEY = "daily_ai_limit";

/** Beijing (UTC+8) natural day string, e.g. 2026-12-26. */
export function beijingDayKey(date = new Date()): string {
    return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Beijing day key offset by N days from today (e.g. -6 for 7-day inclusive window). */
export function beijingDayKeyOffset(daysOffset: number, now = new Date()): string {
    const shifted = new Date(now.getTime() + daysOffset * 24 * 60 * 60 * 1000);
    return beijingDayKey(shifted);
}

export function getGlobalDailyAiLimit(): number {
    const raw = Number(getSetting(GLOBAL_DAILY_AI_LIMIT_KEY) || 0);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

export function setGlobalDailyAiLimit(limit: number): number {
    const normalized = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
    if (normalized > 0) setSetting(GLOBAL_DAILY_AI_LIMIT_KEY, String(normalized));
    else deleteSetting(GLOBAL_DAILY_AI_LIMIT_KEY);
    return normalized;
}

/** Parse optional per-user daily AI limit: null = inherit global, 0 = unlimited for this user, >0 = custom limit. */
export function parseUserDailyAiLimit(raw: unknown): { ok: true; value: number | null } | { ok: false } {
    if (raw === undefined || raw === null || raw === "") return { ok: true, value: null };
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return { ok: false };
    return { ok: true, value: Math.floor(n) };
}

export type QuotaSource = "admin" | "user" | "global" | "none";

export type UserQuotaStatus = {
    dayKey: string;
    used: number;
    limit: number;
    remaining: number | null;
    unlimited: boolean;
    source: QuotaSource;
    userLimit: number | null;
    globalLimit: number;
};

export function resolveEffectiveLimit(
    role: string,
    userLimit: number | null,
    globalLimit: number,
): { unlimited: boolean; limit: number; source: QuotaSource } {
    if (role === "admin") return { unlimited: true, limit: 0, source: "admin" };
    if (userLimit !== null) {
        if (userLimit <= 0) return { unlimited: true, limit: 0, source: "user" };
        return { unlimited: false, limit: userLimit, source: "user" };
    }
    if (globalLimit > 0) return { unlimited: false, limit: globalLimit, source: "global" };
    return { unlimited: true, limit: 0, source: "none" };
}

export function getUserTodayUsageCount(userId: string, dayKey = beijingDayKey()): number {
    const row = db
        .prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = ? AND day_key = ? AND counted = 1 AND status < 400")
        .get(userId, dayKey) as { n: number };
    return row.n;
}

export function getUserQuotaStatus(user: Pick<AuthUser, "id" | "role">): UserQuotaStatus {
    const dayKey = beijingDayKey();
    const row = db.prepare("SELECT daily_ai_limit FROM users WHERE id = ?").get(user.id) as { daily_ai_limit: number | null } | undefined;
    const userLimit = row?.daily_ai_limit ?? null;
    const globalLimit = getGlobalDailyAiLimit();
    const resolved = resolveEffectiveLimit(user.role, userLimit, globalLimit);
    const used = getUserTodayUsageCount(user.id, dayKey);
    const remaining = resolved.unlimited ? null : Math.max(0, resolved.limit - used);
    return {
        dayKey,
        used,
        limit: resolved.limit,
        remaining,
        unlimited: resolved.unlimited,
        source: resolved.source,
        userLimit,
        globalLimit,
    };
}

/**
 * Only write/generation calls (POST/PUT/PATCH, excluding model-list lookups) count against daily quota.
 * Read-only GET requests (model listing, video task polling, CDN media download) never deduct quota.
 */
export function isBillableAiRequest(method: string, target: URL): boolean {
    const upper = method.toUpperCase();
    if (!["POST", "PUT", "PATCH"].includes(upper)) return false;
    const path = target.pathname.toLowerCase();
    if (path.endsWith("/models")) return false;
    return true;
}

export type TokenUsage = {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
};

function toNonNegInt(val: unknown): number {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function extractTokenUsageFromJson(parsed: unknown): TokenUsage {
    if (!parsed || typeof parsed !== "object") return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const obj = parsed as Record<string, unknown>;

    // OpenAI style: { usage: { prompt_tokens, completion_tokens, total_tokens } } or Responses API { usage: { input_tokens, output_tokens, total_tokens } }
    if (obj.usage && typeof obj.usage === "object") {
        const u = obj.usage as Record<string, unknown>;
        const promptTokens = toNonNegInt(u.prompt_tokens ?? u.input_tokens);
        const completionTokens = toNonNegInt(u.completion_tokens ?? u.output_tokens);
        const totalTokens = toNonNegInt(u.total_tokens) || promptTokens + completionTokens;
        if (promptTokens || completionTokens || totalTokens) {
            return { promptTokens, completionTokens, totalTokens };
        }
    }

    // Gemini style: { usageMetadata: { promptTokenCount, candidatesTokenCount, totalTokenCount } }
    if (obj.usageMetadata && typeof obj.usageMetadata === "object") {
        const u = obj.usageMetadata as Record<string, unknown>;
        const promptTokens = toNonNegInt(u.promptTokenCount);
        const completionTokens = toNonNegInt(u.candidatesTokenCount);
        const totalTokens = toNonNegInt(u.totalTokenCount) || promptTokens + completionTokens;
        if (promptTokens || completionTokens || totalTokens) {
            return { promptTokens, completionTokens, totalTokens };
        }
    }

    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}

export function inferRequestCapability(channelModelCap: string | undefined, target: URL, modelName: string): string {
    if (channelModelCap && ["image", "video", "text", "audio"].includes(channelModelCap)) return channelModelCap;
    const path = target.pathname.toLowerCase();
    const model = modelName.toLowerCase();
    if (path.includes("/images/")) return "image";
    if (path.includes("/videos") || path.includes("predictlongrunning")) return "video";
    if (path.includes("/audio/")) return "audio";
    if (model.includes("image") || model.includes("flux") || model.includes("seedream") || model.includes("dall-e") || model.includes("imagen")) return "image";
    if (model.includes("video") || model.includes("veo") || model.includes("sora") || model.includes("kling")) return "video";
    if (model.includes("tts") || model.includes("audio") || model.includes("whisper")) return "audio";
    if (path.includes("/chat/completions") || path.includes("/responses") || path.includes("generatecontent")) return "text";
    return "";
}
