import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { Hono } from "hono";

import { db } from "../db";
import { getGlobalModelConfig, MANAGED_KEY_PLACEHOLDER, type StoredChannel } from "../lib/global-config";
import {
    beijingDayKey,
    extractTokenUsageFromJson,
    getUserQuotaStatus,
    inferRequestCapability,
    isBillableAiRequest,
    type TokenUsage,
} from "../lib/usage-quota";
import type { AuthUser } from "../middleware/auth";

export const aiRoutes = new Hono<{ Variables: { user: AuthUser } }>();

const AI_TIMEOUT_MS = 10 * 60_000;
const MAX_REDIRECTS = 5;

function userOwnChannels(userId: string): StoredChannel[] {
    const row = db.prepare("SELECT data FROM configs WHERE user_id = ?").get(userId) as { data: string } | undefined;
    if (!row) return [];
    try {
        const config = JSON.parse(row.data) as { channels?: StoredChannel[] };
        return Array.isArray(config.channels) ? config.channels : [];
    } catch {
        return [];
    }
}

function resolveProxyChannels(user: AuthUser): StoredChannel[] {
    const globalChannels = getGlobalModelConfig().config?.channels || [];
    if (user.role !== "admin") return globalChannels;
    const seen = new Set(globalChannels.map((ch) => ch.id));
    const merged = [...globalChannels];
    for (const ch of userOwnChannels(user.id)) {
        if (ch && !seen.has(ch.id)) {
            seen.add(ch.id);
            merged.push(ch);
        }
    }
    return merged;
}

function originKey(baseUrl: string) {
    try {
        const url = new URL(baseUrl.trim());
        return url.host.toLowerCase();
    } catch {
        return "";
    }
}

function isPrivateOrInternalHost(hostname: string): boolean {
    const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!clean) return true;
    if (clean === "localhost" || clean.endsWith(".localhost") || clean.endsWith(".local") || clean.endsWith(".internal")) return true;

    const ipVersion = isIP(clean);
    if (ipVersion === 4) {
        const parts = clean.split(".").map((n) => Number(n));
        if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        return false;
    }
    if (ipVersion === 6) {
        if (clean === "::" || clean === "::1") return true;
        if (clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80")) return true;
        if (clean.startsWith("::ffff:")) {
            return isPrivateOrInternalHost(clean.slice("::ffff:".length));
        }
        return false;
    }
    return false;
}

function extractRequestKey(headers: Headers, target: URL) {
    const auth = headers.get("authorization") || "";
    const bearer = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const raw = bearer || (headers.get("x-goog-api-key") || target.searchParams.get("key") || "").trim();
    return raw === MANAGED_KEY_PLACEHOLDER ? "" : raw;
}

function stripPlaceholderCredential(headers: Headers, target: URL) {
    const auth = headers.get("authorization") || "";
    const bearer = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearer === MANAGED_KEY_PLACEHOLDER) headers.delete("authorization");
    if ((headers.get("x-goog-api-key") || "").trim() === MANAGED_KEY_PLACEHOLDER) headers.delete("x-goog-api-key");
    if ((target.searchParams.get("key") || "").trim() === MANAGED_KEY_PLACEHOLDER) target.searchParams.delete("key");
}

function extractRequestModel(target: URL, body: Buffer | undefined, contentType: string) {
    // 1. Gemini REST path: /v1beta/models/{model}:generateContent
    const pathMatch = target.pathname.match(/\/models\/([^/:]+)(?::[a-zA-Z]+)?$/);
    if (pathMatch?.[1]) {
        try {
            return decodeURIComponent(pathMatch[1]).trim();
        } catch {
            return pathMatch[1].trim();
        }
    }
    if (!body || !body.byteLength) return "";
    const lower = contentType.toLowerCase();
    if (lower.includes("application/json")) {
        try {
            const parsed = JSON.parse(body.toString("utf8")) as { model?: unknown };
            return typeof parsed.model === "string" ? parsed.model.trim() : "";
        } catch {
            return "";
        }
    }
    if (lower.includes("multipart/form-data")) {
        const preview = body.subarray(0, Math.min(body.byteLength, 8192)).toString("latin1");
        const match = preview.match(/name="model"\r?\n\r?\n([^\r\n]+)/);
        return match?.[1]?.trim() || "";
    }
    return "";
}

/** Find the channel for the upstream host (disambiguating multi-key same-host channels) and inject its real credential header(s). */
function injectCredential(
    headers: Headers,
    target: URL,
    channels: StoredChannel[],
    body?: Buffer,
): { channel: StoredChannel | null; modelName: string } {
    const host = target.host.toLowerCase();
    const matched = channels.filter((item) => originKey(item.baseUrl || "") === host && item.apiKey && item.apiKey !== MANAGED_KEY_PLACEHOLDER);
    const reqKey = extractRequestKey(headers, target);
    const reqModel = extractRequestModel(target, body, headers.get("content-type") || "");
    stripPlaceholderCredential(headers, target);
    if (!matched.length) return { channel: null, modelName: reqModel };

    const reqChannelId = (headers.get("x-canvas-channel-id") || "").trim();
    const channel =
        (reqChannelId ? matched.find((item) => item.id === reqChannelId) : undefined) ||
        (reqKey ? matched.find((item) => item.apiKey === reqKey) : undefined) ||
        (reqModel ? matched.find((item) => item.models?.some((m) => m.name === reqModel)) : undefined) ||
        matched[0];

    if (!channel || !channel.apiKey) return { channel: null, modelName: reqModel };
    if ((channel.apiFormat || "openai") === "gemini") {
        headers.set("x-goog-api-key", channel.apiKey);
        target.searchParams.set("key", channel.apiKey);
    } else {
        headers.set("authorization", `Bearer ${channel.apiKey}`);
    }
    headers.delete("x-canvas-credential");
    headers.delete("x-canvas-channel-id");
    return { channel, modelName: reqModel };
}

function recordAiUsage(params: {
    userId: string;
    host: string;
    method: string;
    status: number;
    requestBytes: number;
    responseBytes: number;
    model: string;
    channelName: string;
    capability: string;
    tokens: TokenUsage;
    counted: boolean;
}) {
    const now = new Date();
    db.prepare(
        `INSERT INTO ai_usage (
            user_id, host, method, status, request_bytes, response_bytes,
            model, channel_name, capability, prompt_tokens, completion_tokens, total_tokens,
            counted, day_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
        params.userId,
        params.host,
        params.method,
        params.status,
        params.requestBytes,
        params.responseBytes,
        params.model,
        params.channelName,
        params.capability,
        params.tokens.promptTokens,
        params.tokens.completionTokens,
        params.tokens.totalTokens,
        params.counted ? 1 : 0,
        beijingDayKey(now),
        now.toISOString(),
    );
}

/**
 * Use Node's native http/https client instead of undici fetch so slow image/video
 * responses never trip undici's 300s default bodyTimeout (UND_ERR_BODY_TIMEOUT).
 */
function forwardUpstream(
    target: URL,
    method: string,
    headers: Headers,
    body: Buffer | undefined,
    signal: AbortSignal,
    allowedHosts: Set<string>,
    redirectCount = 0,
): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
        const client = target.protocol === "https:" ? https : http;
        const outHeaders: Record<string, string> = {};
        headers.forEach((value, key) => {
            if (["connection", "keep-alive", "transfer-encoding", "upgrade", "accept-encoding"].includes(key.toLowerCase())) return;
            outHeaders[key] = value;
        });
        if (body) outHeaders["content-length"] = String(body.byteLength);

        const req = client.request(
            target,
            { method, headers: outHeaders, timeout: AI_TIMEOUT_MS },
            (res) => {
                const status = res.statusCode || 502;
                const location = res.headers.location;
                if ([301, 302, 303, 307, 308].includes(status) && location && redirectCount < MAX_REDIRECTS) {
                    res.resume();
                    const nextUrl = new URL(location, target);
                    const nextHost = nextUrl.host.toLowerCase();
                    if ((nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") || (!allowedHosts.has(nextHost) && isPrivateOrInternalHost(nextUrl.hostname))) {
                        reject(new Error("redirect-not-allowed"));
                        return;
                    }
                    const nextHeaders = new Headers(headers);
                    if (nextHost !== target.host.toLowerCase()) {
                        nextHeaders.delete("authorization");
                        nextHeaders.delete("x-goog-api-key");
                    }
                    const nextMethod = status === 303 ? "GET" : method;
                    const nextBody = status === 303 ? undefined : body;
                    forwardUpstream(nextUrl, nextMethod, nextHeaders, nextBody, signal, allowedHosts, redirectCount + 1).then(resolve, reject);
                    return;
                }
                res.setTimeout(AI_TIMEOUT_MS, () => {
                    res.destroy(new Error("upstream-body-timeout"));
                });
                resolve(res);
            },
        );

        const onAbort = () => req.destroy(new Error("client-aborted"));
        if (signal.aborted) {
            onAbort();
            return;
        }
        signal.addEventListener("abort", onAbort, { once: true });

        req.on("timeout", () => req.destroy(new Error("upstream-timeout")));
        req.on("error", (err) => {
            signal.removeEventListener("abort", onAbort);
            reject(err);
        });
        req.on("close", () => signal.removeEventListener("abort", onAbort));

        if (body && body.byteLength > 0) req.write(body);
        req.end();
    });
}

aiRoutes.all("/proxy", async (c) => {
    const user = c.get("user");
    const raw = c.req.query("url") || "";
    let target: URL;
    try {
        target = new URL(raw);
    } catch {
        return c.json({ ok: false, error: "invalid-target" }, 400);
    }
    if (target.protocol !== "http:" && target.protocol !== "https:") return c.json({ ok: false, error: "invalid-target" }, 400);

    const channels = resolveProxyChannels(user);
    const allowedHosts = new Set(channels.map((ch) => originKey(ch.baseUrl || "")).filter(Boolean));
    const targetHost = target.host.toLowerCase();
    const isAllowedChannelHost = allowedHosts.has(targetHost);

    // Block SSRF to private/loopback/metadata addresses unless explicitly configured by admin as a channel host.
    if (!isAllowedChannelHost && isPrivateOrInternalHost(target.hostname)) {
        return c.json({ ok: false, error: "host-not-allowed" }, 403);
    }

    // For non-admin members: POST/PUT/DELETE/PATCH must strictly target an admin-configured channel host.
    // GET requests to external public CDNs (e.g. downloading generated video/audio files) are allowed without credentials.
    if (user.role !== "admin" && !isAllowedChannelHost) {
        if (!["GET", "HEAD"].includes(c.req.method)) {
            return c.json({ ok: false, error: "host-not-allowed" }, 403);
        }
    }

    const billable = isBillableAiRequest(c.req.method, target);
    if (billable && user.role !== "admin") {
        const quota = getUserQuotaStatus(user);
        if (!quota.unlimited && quota.used >= quota.limit) {
            return c.json(
                {
                    ok: false,
                    error: {
                        code: "daily-quota-exceeded",
                        message: `今日 AI 调用次数已达上限（${quota.used}/${quota.limit}），请明天 00:00 后再试或联系管理员调整额度`,
                    },
                    quota,
                },
                429,
            );
        }
    }

    const headers = new Headers(c.req.raw.headers);
    headers.delete("host");
    headers.delete("cookie");
    headers.delete("content-length");

    let body: Buffer | undefined;
    if (!["GET", "HEAD"].includes(c.req.method)) body = Buffer.from(await c.req.arrayBuffer());

    let matchedChannel: StoredChannel | null = null;
    let modelName = "";
    if (isAllowedChannelHost) {
        const injected = injectCredential(headers, target, channels, body);
        matchedChannel = injected.channel;
        modelName = injected.modelName;
    } else if (user.role !== "admin") {
        // Never forward credentials to third-party public CDN downloads.
        headers.delete("authorization");
        headers.delete("x-goog-api-key");
        headers.delete("x-canvas-credential");
        headers.delete("x-canvas-channel-id");
        target.searchParams.delete("key");
    } else {
        modelName = extractRequestModel(target, body, headers.get("content-type") || "");
        stripPlaceholderCredential(headers, target);
        headers.delete("x-canvas-credential");
        headers.delete("x-canvas-channel-id");
    }

    const channelModelCap = matchedChannel?.models?.find((m) => m.name === modelName)?.capability;
    const capability = inferRequestCapability(channelModelCap, target, modelName);
    const channelName = matchedChannel?.name || "";

    let upstream: http.IncomingMessage;
    try {
        upstream = await forwardUpstream(target, c.req.method, headers, body, c.req.raw.signal, allowedHosts);
    } catch (err) {
        if (err instanceof Error && err.message === "redirect-not-allowed") {
            return c.json({ ok: false, error: "host-not-allowed" }, 403);
        }
        return c.json({ ok: false, error: "upstream-unreachable" }, 502);
    }

    const status = upstream.statusCode || 502;
    const contentType = String(upstream.headers["content-type"] || "").toLowerCase();
    const isStream = contentType.includes("text/event-stream");

    const responseHeaders = new Headers();
    for (const [key, value] of Object.entries(upstream.headers)) {
        if (!value) continue;
        if (["content-encoding", "content-length", "transfer-encoding", "connection"].includes(key.toLowerCase())) continue;
        responseHeaders.set(key, Array.isArray(value) ? value.join(", ") : value);
    }

    // For non-SSE calls (like /images/edits), buffer the upstream body cleanly so mid-transfer drops
    // return a structured 502 instead of half-baked 200 (ERR_INCOMPLETE_CHUNKED_ENCODING).
    if (!isStream) {
        let payload: Buffer;
        try {
            const chunks: Buffer[] = [];
            for await (const chunk of upstream) {
                chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
            }
            payload = Buffer.concat(chunks);
        } catch {
            return c.json({ ok: false, error: "upstream-stream-interrupted" }, 502);
        }

        let tokens: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
        if (status < 400 && contentType.includes("json") && payload.byteLength > 0 && payload.byteLength < 2 * 1024 * 1024) {
            try {
                tokens = extractTokenUsageFromJson(JSON.parse(payload.toString("utf8")));
            } catch {
                // Ignore non-standard JSON responses.
            }
        }

        recordAiUsage({
            userId: user.id,
            host: target.host,
            method: c.req.method,
            status,
            requestBytes: body?.byteLength || 0,
            responseBytes: payload.byteLength,
            model: modelName,
            channelName,
            capability,
            tokens,
            counted: billable,
        });
        responseHeaders.set("content-length", String(payload.byteLength));
        return new Response(new Uint8Array(payload), { status, headers: responseHeaders });
    }

    // Stream SSE transparently while passively inspecting lines for OpenAI/Gemini usage metadata.
    const decoder = new TextDecoder();
    let lineBuffer = "";
    let streamedBytes = 0;
    let streamTokens: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    let recorded = false;

    const finalizeStreamUsage = () => {
        if (recorded) return;
        recorded = true;
        try {
            recordAiUsage({
                userId: user.id,
                host: target.host,
                method: c.req.method,
                status,
                requestBytes: body?.byteLength || 0,
                responseBytes: streamedBytes || Number(upstream.headers["content-length"] || 0),
                model: modelName,
                channelName,
                capability,
                tokens: streamTokens,
                counted: billable,
            });
        } catch {
            // Never crash the response stream on telemetry errors.
        }
    };

    const inspectLines = (text: string) => {
        lineBuffer += text;
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() || "";
        // Guard against unbounded single-line buffers on malformed streams.
        if (lineBuffer.length > 65_536) lineBuffer = "";
        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) continue;
            const jsonText = line.slice(5).trim();
            if (!jsonText || jsonText === "[DONE]" || !jsonText.startsWith("{")) continue;
            if (!jsonText.includes("usage")) continue;
            try {
                const parsed = extractTokenUsageFromJson(JSON.parse(jsonText));
                if (parsed.totalTokens > 0 || parsed.promptTokens > 0 || parsed.completionTokens > 0) {
                    streamTokens = parsed;
                }
            } catch {
                // Ignore malformed chunks.
            }
        }
    };

    const webStream = Readable.toWeb(upstream) as ReadableStream<Uint8Array>;
    const meteredStream = webStream.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                streamedBytes += chunk.byteLength;
                try {
                    inspectLines(decoder.decode(chunk, { stream: true }));
                } catch {
                    // Ignore decode errors.
                }
                controller.enqueue(chunk);
            },
            flush() {
                try {
                    const tail = decoder.decode();
                    if (tail) inspectLines(`${tail}\n`);
                } catch {
                    // Ignore tail decode errors.
                }
                finalizeStreamUsage();
            },
        }),
    );

    c.req.raw.signal.addEventListener("abort", finalizeStreamUsage, { once: true });
    return new Response(meteredStream, { status, headers: responseHeaders });
});
