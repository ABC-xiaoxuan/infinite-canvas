import { randomInt } from "node:crypto";

import { db } from "../db";
import { getSetting, setSetting } from "./store";

export type RegistrationMode = "closed" | "invite" | "open";

export type RegistrationSettings = {
    mode: RegistrationMode;
    requireApproval: boolean;
    defaultTrialDays: number;
    defaultDailyAiLimit: number | null;
    maxPerIpPerHour: number;
    welcomeNotice: string;
};

export type SiteAnnouncement = {
    enabled: boolean;
    text: string;
    tone: "info" | "warning";
};

export type InviteCodeRow = {
    code: string;
    note: string;
    max_uses: number;
    used_count: number;
    expires_at: string | null;
    trial_days: number;
    daily_ai_limit: number | null;
    disabled: number;
    created_by: string;
    created_at: string;
};

const REGISTRATION_SETTINGS_KEY = "registration_settings_v1";
const SITE_ANNOUNCEMENT_KEY = "site_announcement_v1";
const ENV_INVITE_CODE = (process.env.INVITE_CODE || "").trim();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function getLegacyInviteCode(): string {
    return (getSetting("invite_code") || ENV_INVITE_CODE).trim();
}

export function getRegistrationSettings(): RegistrationSettings {
    const raw = getSetting(REGISTRATION_SETTINGS_KEY);
    if (raw) {
        try {
            const parsed = JSON.parse(raw) as Partial<RegistrationSettings>;
            const mode: RegistrationMode =
                parsed.mode === "closed" || parsed.mode === "invite" || parsed.mode === "open" ? parsed.mode : "open";
            return {
                mode,
                requireApproval: Boolean(parsed.requireApproval),
                defaultTrialDays: Math.max(0, Math.min(3650, Math.floor(Number(parsed.defaultTrialDays) || 0))),
                defaultDailyAiLimit:
                    parsed.defaultDailyAiLimit === null || parsed.defaultDailyAiLimit === undefined
                        ? null
                        : Math.max(0, Math.min(100000, Math.floor(Number(parsed.defaultDailyAiLimit) || 0))),
                maxPerIpPerHour: Math.max(1, Math.min(200, Math.floor(Number(parsed.maxPerIpPerHour) || 5))),
                welcomeNotice: typeof parsed.welcomeNotice === "string" ? parsed.welcomeNotice.trim().slice(0, 300) : "",
            };
        } catch {
            // Fall through to default.
        }
    }

    // Default behavior for C-end readiness:
    // If legacy static invite_code was already configured, stay in "invite" mode; otherwise default to "open" with safe defaults.
    const hasLegacyCode = Boolean(getLegacyInviteCode());
    return {
        mode: hasLegacyCode ? "invite" : "open",
        requireApproval: false,
        defaultTrialDays: 0,
        defaultDailyAiLimit: 10,
        maxPerIpPerHour: 5,
        welcomeNotice: "",
    };
}

export function saveRegistrationSettings(input: Partial<RegistrationSettings>): RegistrationSettings {
    const current = getRegistrationSettings();
    const mode: RegistrationMode =
        input.mode === "closed" || input.mode === "invite" || input.mode === "open" ? input.mode : current.mode;
    const next: RegistrationSettings = {
        mode,
        requireApproval: input.requireApproval !== undefined ? Boolean(input.requireApproval) : current.requireApproval,
        defaultTrialDays:
            input.defaultTrialDays !== undefined
                ? Math.max(0, Math.min(3650, Math.floor(Number(input.defaultTrialDays) || 0)))
                : current.defaultTrialDays,
        defaultDailyAiLimit:
            input.defaultDailyAiLimit !== undefined
                ? input.defaultDailyAiLimit === null
                    ? null
                    : Math.max(0, Math.min(100000, Math.floor(Number(input.defaultDailyAiLimit) || 0)))
                : current.defaultDailyAiLimit,
        maxPerIpPerHour:
            input.maxPerIpPerHour !== undefined
                ? Math.max(1, Math.min(200, Math.floor(Number(input.maxPerIpPerHour) || 5)))
                : current.maxPerIpPerHour,
        welcomeNotice:
            input.welcomeNotice !== undefined ? String(input.welcomeNotice || "").trim().slice(0, 300) : current.welcomeNotice,
    };
    setSetting(REGISTRATION_SETTINGS_KEY, JSON.stringify(next));
    return next;
}

export function getSiteAnnouncement(): SiteAnnouncement {
    const raw = getSetting(SITE_ANNOUNCEMENT_KEY);
    if (raw) {
        try {
            const parsed = JSON.parse(raw) as Partial<SiteAnnouncement>;
            return {
                enabled: Boolean(parsed.enabled),
                text: typeof parsed.text === "string" ? parsed.text.trim().slice(0, 300) : "",
                tone: parsed.tone === "warning" ? "warning" : "info",
            };
        } catch {
            // Fall through.
        }
    }
    return { enabled: false, text: "", tone: "info" };
}

export function saveSiteAnnouncement(input: Partial<SiteAnnouncement>): SiteAnnouncement {
    const current = getSiteAnnouncement();
    const next: SiteAnnouncement = {
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : current.enabled,
        text: input.text !== undefined ? String(input.text || "").trim().slice(0, 300) : current.text,
        tone: input.tone === "warning" ? "warning" : input.tone === "info" ? "info" : current.tone,
    };
    setSetting(SITE_ANNOUNCEMENT_KEY, JSON.stringify(next));
    return next;
}

export function generateInviteCode(prefix = "", length = 8): string {
    const cleanPrefix = prefix
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_-]/g, "")
        .slice(0, 10);
    let body = "";
    for (let i = 0; i < length; i += 1) {
        body += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    }
    return cleanPrefix ? `${cleanPrefix}-${body}` : body;
}

export function serializeInviteCode(row: InviteCodeRow) {
    const expired = Boolean(row.expires_at && new Date(row.expires_at).getTime() <= Date.now());
    const exhausted = row.max_uses > 0 && row.used_count >= row.max_uses;
    return {
        code: row.code,
        note: row.note,
        maxUses: row.max_uses,
        usedCount: row.used_count,
        expiresAt: row.expires_at,
        expired,
        exhausted,
        trialDays: row.trial_days,
        dailyAiLimit: row.daily_ai_limit,
        disabled: row.disabled === 1,
        createdBy: row.created_by,
        createdAt: row.created_at,
    };
}

/** In-memory sliding window rate limit for registration per IP per hour. */
const registerIpBuckets = new Map<string, number[]>();

export function checkRegisterRateLimit(ip: string, maxPerHour: number): boolean {
    if (maxPerHour <= 0) return true;
    const now = Date.now();
    const cutoff = now - 60 * 60 * 1000;
    const key = ip || "unknown";
    const list = (registerIpBuckets.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= maxPerHour) {
        registerIpBuckets.set(key, list);
        return false;
    }
    list.push(now);
    registerIpBuckets.set(key, list);
    // Occasional prune to keep map small.
    if (registerIpBuckets.size > 5000) {
        for (const [k, v] of registerIpBuckets.entries()) {
            if (!v.some((ts) => ts > cutoff)) registerIpBuckets.delete(k);
        }
    }
    return true;
}

export type InviteConsumeResult =
    | { ok: true; source: string; trialDays: number; dailyAiLimit: number | null }
    | { ok: false; error: "invalid-invite-code" | "invite-code-expired" | "invite-code-exhausted" | "invite-code-disabled" };

/**
 * Validate and consume a registration invite code atomically.
 * Checks both the multi-batch `invite_codes` table and the legacy static `invite_code`.
 */
export function validateAndConsumeInviteCode(rawCode: string): InviteConsumeResult {
    const code = rawCode.trim();
    if (!code) return { ok: false, error: "invalid-invite-code" };

    // 1. Check multi-batch invite_codes table (case-insensitive uppercase match or exact match)
    const row = (db.prepare("SELECT * FROM invite_codes WHERE code = ? OR code = ? LIMIT 1").get(code, code.toUpperCase()) as
        | InviteCodeRow
        | undefined);
    if (row) {
        if (row.disabled === 1) return { ok: false, error: "invite-code-disabled" };
        if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
            return { ok: false, error: "invite-code-expired" };
        }
        const updated =
            row.max_uses > 0
                ? db
                      .prepare("UPDATE invite_codes SET used_count = used_count + 1 WHERE code = ? AND disabled = 0 AND used_count < max_uses")
                      .run(row.code)
                : db.prepare("UPDATE invite_codes SET used_count = used_count + 1 WHERE code = ? AND disabled = 0").run(row.code);
        if (updated.changes === 0) return { ok: false, error: "invite-code-exhausted" };
        return {
            ok: true,
            source: `invite:${row.code}`,
            trialDays: Math.max(0, row.trial_days || 0),
            dailyAiLimit: row.daily_ai_limit,
        };
    }

    // 2. Fallback to legacy static invite_code
    const legacy = getLegacyInviteCode();
    if (legacy && code === legacy) {
        return { ok: true, source: "invite:通用码", trialDays: 0, dailyAiLimit: null };
    }

    return { ok: false, error: "invalid-invite-code" };
}
