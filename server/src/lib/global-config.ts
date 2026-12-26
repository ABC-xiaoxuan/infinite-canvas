import { db } from "../db";
import { getSetting, setSetting } from "./store";
import type { AuthUser } from "../middleware/auth";

export const GLOBAL_MODEL_CONFIG_KEY = "global_model_config";
export const MANAGED_KEY_PLACEHOLDER = "__server_managed__";

export type StoredChannelModel = {
    name: string;
    capability: "image" | "video" | "text" | "audio";
    script?: string;
};

export type StoredChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: "openai" | "gemini";
    models: StoredChannelModel[];
};

export type GlobalModelConfig = {
    channels: StoredChannel[];
    imageModel: string;
    videoModel: string;
    textModel: string;
    audioModel: string;
    updatedAt: string;
};

const MODEL_CAPABILITIES = new Set(["image", "video", "text", "audio"]);

function normalizeCapability(value: unknown): "image" | "video" | "text" | "audio" {
    return typeof value === "string" && MODEL_CAPABILITIES.has(value) ? (value as "image" | "video" | "text" | "audio") : "text";
}

function normalizeChannel(raw: unknown, index: number, existingMap?: Map<string, StoredChannel>): StoredChannel | null {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : index === 0 ? "default" : `channel-${index + 1}`;
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : `Channel ${index + 1}`;
    const baseUrl = typeof item.baseUrl === "string" ? item.baseUrl.trim() : "";
    let apiKey = typeof item.apiKey === "string" ? item.apiKey.trim() : "";
    if (apiKey === MANAGED_KEY_PLACEHOLDER) {
        apiKey = existingMap?.get(id)?.apiKey || "";
    }
    const apiFormat = item.apiFormat === "gemini" ? "gemini" : "openai";
    const rawModels = Array.isArray(item.models) ? item.models : [];
    const seen = new Set<string>();
    const models: StoredChannelModel[] = [];
    for (const entry of rawModels) {
        const modelName = (typeof entry === "string" ? entry : (entry as { name?: unknown })?.name || "").toString().trim();
        if (!modelName || seen.has(modelName)) continue;
        seen.add(modelName);
        const capability = typeof entry === "string" ? "text" : normalizeCapability((entry as { capability?: unknown })?.capability);
        const script = typeof entry === "string" ? undefined : typeof (entry as { script?: unknown })?.script === "string" ? (entry as { script: string }).script.trim() || undefined : undefined;
        models.push(script ? { name: modelName, capability, script } : { name: modelName, capability });
    }
    return { id, name, baseUrl, apiKey, apiFormat, models };
}

export function modelOptionsFromChannels(channels: StoredChannel[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const channel of channels) {
        for (const model of channel.models) {
            const value = `${channel.id}::${model.name}`;
            if (!seen.has(value)) {
                seen.add(value);
                out.push(value);
            }
        }
    }
    return out;
}

function pickValidModel(channels: StoredChannel[], capability: "image" | "video" | "text" | "audio", preferred: unknown): string {
    const options = channels.flatMap((ch) => ch.models.filter((m) => m.capability === capability).map((m) => `${ch.id}::${m.name}`));
    const pref = typeof preferred === "string" ? preferred.trim() : "";
    if (pref && options.includes(pref)) return pref;
    // Match bare model name if unambiguous
    if (pref && !pref.includes("::")) {
        const found = options.find((opt) => opt.endsWith(`::${pref}`));
        if (found) return found;
    }
    return options[0] || "";
}

function hasUsableChannel(channels: StoredChannel[]): boolean {
    return channels.some((ch) => Boolean(ch.baseUrl.trim() && ch.apiKey.trim()));
}

function parseRawGlobalConfig(raw: Record<string, unknown>, existing?: GlobalModelConfig | null): GlobalModelConfig {
    const existingMap = new Map((existing?.channels || []).map((ch) => [ch.id, ch]));
    const rawChannels = Array.isArray(raw.channels) ? raw.channels : [];
    const channels = rawChannels
        .map((item, index) => normalizeChannel(item, index, existingMap))
        .filter((item): item is StoredChannel => Boolean(item));
    return {
        channels,
        imageModel: pickValidModel(channels, "image", raw.imageModel || raw.model),
        videoModel: pickValidModel(channels, "video", raw.videoModel),
        textModel: pickValidModel(channels, "text", raw.textModel),
        audioModel: pickValidModel(channels, "audio", raw.audioModel),
        updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    };
}

/**
 * Load the global model configuration managed by admins.
 * Falls back transparently to the first configured admin's saved config when not yet explicitly saved,
 * so existing deployments work seamlessly right after upgrade.
 */
export function getGlobalModelConfig(): { config: GlobalModelConfig | null; initialized: boolean } {
    const stored = getSetting(GLOBAL_MODEL_CONFIG_KEY);
    if (stored) {
        try {
            const parsed = JSON.parse(stored) as Record<string, unknown>;
            return { config: parseRawGlobalConfig(parsed), initialized: true };
        } catch {
            // Fall through to admin fallback if corrupted.
        }
    }
    const adminRows = db
        .prepare(
            `SELECT c.data, c.updated_at FROM configs c
             JOIN users u ON u.id = c.user_id
             WHERE u.role = 'admin' AND u.disabled = 0
             ORDER BY c.updated_at DESC`,
        )
        .all() as Array<{ data: string; updated_at: string }>;

    for (const row of adminRows) {
        try {
            const parsed = JSON.parse(row.data) as Record<string, unknown>;
            const candidate = parseRawGlobalConfig({ ...parsed, updatedAt: row.updated_at });
            if (hasUsableChannel(candidate.channels)) {
                return { config: candidate, initialized: false };
            }
        } catch {
            continue;
        }
    }
    return { config: null, initialized: false };
}

export function saveGlobalModelConfig(raw: Record<string, unknown>): GlobalModelConfig {
    const current = getGlobalModelConfig().config;
    const next = parseRawGlobalConfig({ ...raw, updatedAt: new Date().toISOString() }, current);
    setSetting(GLOBAL_MODEL_CONFIG_KEY, JSON.stringify(next));
    return next;
}

export function maskChannelsForMember(channels: StoredChannel[]): StoredChannel[] {
    return channels.map((ch) => ({
        ...ch,
        apiKey: ch.apiKey.trim() ? MANAGED_KEY_PLACEHOLDER : "",
    }));
}

/** Personal preference fields a member may customize without touching shared channels or keys. */
const MEMBER_PREFERENCE_KEYS = [
    "imageModel",
    "videoModel",
    "textModel",
    "audioModel",
    "model",
    "audioVoice",
    "audioFormat",
    "audioSpeed",
    "audioInstructions",
    "videoSeconds",
    "vquality",
    "videoGenerateAudio",
    "videoWatermark",
    "videoMode",
    "systemPrompt",
    "reasoningEffort",
    "quality",
    "size",
    "background",
    "count",
    "canvasImageCount",
    "nodeRegenerateBehavior",
    "autoFocusOnSelect",
] as const;

export function pickMemberPreferences(input: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of MEMBER_PREFERENCE_KEYS) {
        if (input[key] !== undefined) out[key] = input[key];
    }
    return out;
}

export function buildEffectiveUserConfig(
    user: AuthUser,
    storedUserConfig: Record<string, unknown> | null,
    userUpdatedAt: string | null,
): { config: Record<string, unknown> | null; updatedAt: string | null; managedByAdmin: boolean; hasGlobalChannels: boolean } {
    const { config: globalConfig } = getGlobalModelConfig();
    const isAdmin = user.role === "admin";
    const globalChannels = globalConfig?.channels || [];
    const hasGlobal = hasUsableChannel(globalChannels);

    if (!isAdmin) {
        const prefs = storedUserConfig ? pickMemberPreferences(storedUserConfig) : {};
        const maskedChannels = maskChannelsForMember(globalChannels);
        const models = modelOptionsFromChannels(maskedChannels);
        const imageModel = pickValidModel(maskedChannels, "image", prefs.imageModel || globalConfig?.imageModel);
        const videoModel = pickValidModel(maskedChannels, "video", prefs.videoModel || globalConfig?.videoModel);
        const textModel = pickValidModel(maskedChannels, "text", prefs.textModel || globalConfig?.textModel);
        const audioModel = pickValidModel(maskedChannels, "audio", prefs.audioModel || globalConfig?.audioModel);
        const first = maskedChannels[0];
        const merged: Record<string, unknown> = {
            ...prefs,
            channelMode: "local",
            proxyEnabled: false,
            channels: maskedChannels,
            models,
            baseUrl: first?.baseUrl || "",
            apiKey: first?.apiKey || "",
            apiFormat: first?.apiFormat || "openai",
            model: imageModel || textModel || models[0] || "",
            imageModel,
            videoModel,
            textModel,
            audioModel,
        };
        return {
            config: merged,
            updatedAt: globalConfig?.updatedAt || userUpdatedAt,
            managedByAdmin: true,
            hasGlobalChannels: hasGlobal,
        };
    }

    // Admin user: merge global channels (with real keys) as canonical channel source when available.
    if (globalConfig) {
        const base = storedUserConfig ? { ...storedUserConfig } : {};
        const models = modelOptionsFromChannels(globalChannels);
        const imageModel = pickValidModel(globalChannels, "image", globalConfig.imageModel || base.imageModel);
        const videoModel = pickValidModel(globalChannels, "video", globalConfig.videoModel || base.videoModel);
        const textModel = pickValidModel(globalChannels, "text", globalConfig.textModel || base.textModel);
        const audioModel = pickValidModel(globalChannels, "audio", globalConfig.audioModel || base.audioModel);
        const first = globalChannels[0];
        const merged: Record<string, unknown> = {
            ...base,
            channelMode: "local",
            channels: globalChannels,
            models,
            baseUrl: first?.baseUrl || (typeof base.baseUrl === "string" ? base.baseUrl : ""),
            apiKey: first?.apiKey || (typeof base.apiKey === "string" ? base.apiKey : ""),
            apiFormat: first?.apiFormat || (base.apiFormat === "gemini" ? "gemini" : "openai"),
            model: imageModel || textModel || models[0] || "",
            imageModel,
            videoModel,
            textModel,
            audioModel,
        };
        return {
            config: merged,
            updatedAt: globalConfig.updatedAt || userUpdatedAt,
            managedByAdmin: false,
            hasGlobalChannels: hasGlobal,
        };
    }

    return {
        config: storedUserConfig,
        updatedAt: userUpdatedAt,
        managedByAdmin: false,
        hasGlobalChannels: false,
    };
}
