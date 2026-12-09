import { Hono } from "hono";

import { db } from "../db";
import type { AuthUser } from "../middleware/auth";

export const aiRoutes = new Hono<{ Variables: { user: AuthUser } }>();

const AI_TIMEOUT_MS = 10 * 60_000;

type StoredChannel = { id?: string; name?: string; baseUrl?: string; apiKey?: string; apiFormat?: string };

function storedChannels(userId: string): StoredChannel[] {
    const row = db.prepare("SELECT data FROM configs WHERE user_id = ?").get(userId) as { data: string } | undefined;
    if (!row) return [];
    try {
        const config = JSON.parse(row.data) as { channels?: StoredChannel[] };
        return Array.isArray(config.channels) ? config.channels : [];
    } catch {
        return [];
    }
}

function originKey(baseUrl: string) {
    try {
        const url = new URL(baseUrl.trim());
        return url.host.toLowerCase();
    } catch {
        return "";
    }
}

/** Find the caller's channel for the upstream host and inject its credential header(s). */
function injectCredential(headers: Headers, target: URL, channels: StoredChannel[]) {
    const host = target.host.toLowerCase();
    const channel = channels.find((item) => originKey(item.baseUrl || "") === host);
    if (!channel || !channel.apiKey) return;
    if ((channel.apiFormat || "openai") === "gemini") {
        headers.set("x-goog-api-key", channel.apiKey);
        // Gemini file download URIs authenticate via a `key` query parameter instead of a header.
        if (!target.searchParams.has("key")) target.searchParams.set("key", channel.apiKey);
    } else {
        headers.set("authorization", `Bearer ${channel.apiKey}`);
    }
    // Strip any browser-supplied credential placeholders.
    headers.delete("x-canvas-credential");
}

/**
 * General AI forwarding: the browser sends the upstream URL in `?url=`, the server
 * injects the caller's stored credentials for that origin, so API keys never reach
 * the browser. Channel credentials live in the user's synced config JSON, so the
 * config store is the single source of truth (same shape as the web AiConfig).
 */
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

    const headers = new Headers(c.req.raw.headers);
    headers.delete("host");
    headers.delete("cookie");
    headers.delete("content-length");
    const channels = storedChannels(user.id);
    injectCredential(headers, target, channels);

    let body: ArrayBuffer | undefined;
    if (!["GET", "HEAD"].includes(c.req.method)) body = await c.req.arrayBuffer();

    let upstream: Response;
    try {
        upstream = await fetch(target.toString(), {
            method: c.req.method,
            headers,
            body,
            signal: AbortSignal.timeout(AI_TIMEOUT_MS),
            redirect: "follow",
        });
    } catch {
        return c.json({ ok: false, error: "upstream-unreachable" }, 502);
    }

    // Usage metadata only (host, method, status, byte counts) — never prompt or response content.
    const responseBytes = Number(upstream.headers.get("content-length") || 0);
    db.prepare("INSERT INTO ai_usage (user_id, host, method, status, request_bytes, response_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        user.id,
        target.host,
        c.req.method,
        upstream.status,
        body?.byteLength || 0,
        responseBytes,
        new Date().toISOString(),
    );

    const responseHeaders = new Headers();
    for (const [key, value] of upstream.headers) {
        if (["content-encoding", "content-length", "transfer-encoding", "connection"].includes(key.toLowerCase())) continue;
        responseHeaders.set(key, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
});
