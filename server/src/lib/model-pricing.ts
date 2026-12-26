import { db } from "../db";
import { getGlobalModelConfig } from "./global-config";
import { getSetting, setSetting } from "./store";

export const MODEL_PRICING_CONFIG_KEY = "model_pricing_config";

export type PricingCurrency = "CNY" | "USD";
export type PricingMode = "per_call" | "per_1m_tokens";

export type ModelPriceEntry = {
    model: string;
    mode: PricingMode;
    perCall: number;
    inputPer1M: number;
    outputPer1M: number;
    note?: string;
};

export type ModelPricingConfig = {
    currency: PricingCurrency;
    items: ModelPriceEntry[];
    updatedAt: string;
};

export type KnownModelInfo = {
    model: string;
    channelName: string;
    capability: string;
};

function toNonNegNumber(raw: unknown): number {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 1_000_000) / 1_000_000;
}

export function roundCurrency(n: number): number {
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 1_000_000) / 1_000_000;
}

function normalizePriceEntry(raw: unknown): ModelPriceEntry | null {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const model = typeof item.model === "string" ? item.model.trim() : "";
    if (!model || model.length > 160) return null;
    const mode: PricingMode = item.mode === "per_1m_tokens" ? "per_1m_tokens" : "per_call";
    const perCall = toNonNegNumber(item.perCall);
    const inputPer1M = toNonNegNumber(item.inputPer1M);
    const outputPer1M = toNonNegNumber(item.outputPer1M);
    const note = typeof item.note === "string" ? item.note.trim().slice(0, 120) : "";
    // Skip completely empty entries (no price set in active mode)
    const hasPrice = mode === "per_call" ? perCall > 0 : inputPer1M > 0 || outputPer1M > 0;
    if (!hasPrice) return null;
    return note ? { model, mode, perCall, inputPer1M, outputPer1M, note } : { model, mode, perCall, inputPer1M, outputPer1M };
}

export function getModelPricingConfig(): ModelPricingConfig {
    const stored = getSetting(MODEL_PRICING_CONFIG_KEY);
    if (stored) {
        try {
            const parsed = JSON.parse(stored) as Record<string, unknown>;
            const currency: PricingCurrency = parsed.currency === "USD" ? "USD" : "CNY";
            const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
            const seen = new Set<string>();
            const items: ModelPriceEntry[] = [];
            for (const raw of rawItems) {
                const entry = normalizePriceEntry(raw);
                if (!entry || seen.has(entry.model)) continue;
                seen.add(entry.model);
                items.push(entry);
            }
            return {
                currency,
                items,
                updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
            };
        } catch {
            // Fall through to default empty config.
        }
    }
    return { currency: "CNY", items: [], updatedAt: "" };
}

export function saveModelPricingConfig(input: { currency?: unknown; items?: unknown }): ModelPricingConfig {
    const currency: PricingCurrency = input.currency === "USD" ? "USD" : "CNY";
    const rawItems = Array.isArray(input.items) ? input.items : [];
    const seen = new Set<string>();
    const items: ModelPriceEntry[] = [];
    for (const raw of rawItems) {
        const entry = normalizePriceEntry(raw);
        if (!entry || seen.has(entry.model)) continue;
        seen.add(entry.model);
        items.push(entry);
    }
    const saved: ModelPricingConfig = {
        currency,
        items,
        updatedAt: new Date().toISOString(),
    };
    setSetting(MODEL_PRICING_CONFIG_KEY, JSON.stringify(saved));
    return saved;
}

export function buildPriceMap(config: ModelPricingConfig): Map<string, ModelPriceEntry> {
    return new Map(config.items.map((item) => [item.model, item]));
}

export function estimateCostForModel(
    priceMap: Map<string, ModelPriceEntry>,
    model: string,
    successCalls: number,
    promptTokens: number,
    completionTokens: number,
    totalTokens: number,
): { priced: boolean; cost: number; entry: ModelPriceEntry | null } {
    if (!model) return { priced: false, cost: 0, entry: null };
    const entry = priceMap.get(model);
    if (!entry) return { priced: false, cost: 0, entry: null };
    if (entry.mode === "per_call") {
        return { priced: true, cost: roundCurrency(Math.max(0, successCalls) * entry.perCall), entry };
    }
    if (promptTokens > 0 || completionTokens > 0) {
        const cost = (Math.max(0, promptTokens) / 1_000_000) * entry.inputPer1M + (Math.max(0, completionTokens) / 1_000_000) * entry.outputPer1M;
        return { priced: true, cost: roundCurrency(cost), entry };
    }
    if (totalTokens > 0) {
        const unit =
            entry.inputPer1M > 0 && entry.outputPer1M > 0
                ? (entry.inputPer1M + entry.outputPer1M) / 2
                : entry.inputPer1M || entry.outputPer1M;
        return { priced: true, cost: roundCurrency((totalTokens / 1_000_000) * unit), entry };
    }
    return { priced: true, cost: 0, entry };
}

/** Collect all known models from admin global channels + historical ai_usage rows so admin can fill prices without typing names. */
export function listKnownModels(): KnownModelInfo[] {
    const map = new Map<string, KnownModelInfo>();
    const { config: globalConfig } = getGlobalModelConfig();
    if (globalConfig) {
        for (const ch of globalConfig.channels) {
            for (const m of ch.models) {
                if (!m.name || map.has(m.name)) continue;
                map.set(m.name, { model: m.name, channelName: ch.name, capability: m.capability });
            }
        }
    }
    const usageModels = db
        .prepare(
            `SELECT model, MAX(channel_name) AS channelName, MAX(capability) AS capability
             FROM ai_usage
             WHERE model != ''
             GROUP BY model
             ORDER BY COUNT(*) DESC
             LIMIT 100`,
        )
        .all() as Array<{ model: string; channelName: string; capability: string }>;
    for (const row of usageModels) {
        if (!row.model || map.has(row.model)) continue;
        map.set(row.model, { model: row.model, channelName: row.channelName || "", capability: row.capability || "" });
    }
    return Array.from(map.values());
}
