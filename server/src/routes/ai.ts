import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { Hono } from "hono";

import { db } from "../db";
import type { AuthUser } from "../middleware/auth";

export const aiRoutes = new Hono<{ Variables: { user: AuthUser } }>();

const AI_TIMEOUT_MS = 10 * 60_000;
const MAX_REDIRECTS = 5;

type StoredChannel = {
    id?: string;
    name?: string;
    baseUrl?: string;
    apiKey?: string;
    apiFormat?: string;
    models?: Array<{ name?: string; capability?: string }>;
};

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

function extractRequestKey(headers: Headers, target: URL) {
    const auth = headers.get("authorization") || "";
    const bearer = auth.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearer) return bearer;
    return (headers.get("x-goog-api-key") || target.searchParams.get("key") || "").trim();
}

function extractRequestModel(body: Buffer | undefined, contentType: string) {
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

/** Find the caller's channel for the upstream host (disambiguating multi-key same-host channels) and inject its credential header(s). */
function injectCredential(headers: Headers, target: URL, channels: StoredChannel[], body?: Buffer) {
    const host = target.host.toLowerCase();
    const matched = channels.filter((item) => originKey(item.baseUrl || "") === host && item.apiKey);
    if (!matched.length) return;

    const reqKey = extractRequestKey(headers, target);
    const reqModel = extractRequestModel(body, headers.get("content-type") || "");
    const channel =
        (reqKey ? matched.find((item) => item.apiKey === reqKey) : undefined) ||
        (reqModel ? matched.find((item) => item.models?.some((m) => m.name === reqModel)) : undefined) ||
        matched[0];

    if (!channel || !channel.apiKey) return;
    if ((channel.apiFormat || "openai") === "gemini") {
        headers.set("x-goog-api-key", channel.apiKey);
        if (!target.searchParams.has("key")) target.searchParams.set("key", channel.apiKey);
    } else {
        headers.set("authorization", `Bearer ${channel.apiKey}`);
    }
    headers.delete("x-canvas-credential");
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
                    const nextMethod = status === 303 ? "GET" : method;
                    const nextBody = status === 303 ? undefined : body;
                    forwardUpstream(nextUrl, nextMethod, headers, nextBody, signal, redirectCount + 1).then(resolve, reject);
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

    const headers = new Headers(c.req.raw.headers);
    headers.delete("host");
    headers.delete("cookie");
    headers.delete("content-length");

    let body: Buffer | undefined;
    if (!["GET", "HEAD"].includes(c.req.method)) body = Buffer.from(await c.req.arrayBuffer());

    const channels = storedChannels(user.id);
    injectCredential(headers, target, channels, body);

    let upstream: http.IncomingMessage;
    try {
        upstream = await forwardUpstream(target, c.req.method, headers, body, c.req.raw.signal);
    } catch {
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

        db.prepare("INSERT INTO ai_usage (user_id, host, method, status, request_bytes, response_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
            user.id,
            target.host,
            c.req.method,
            status,
            body?.byteLength || 0,
            payload.byteLength,
            new Date().toISOString(),
        );
        responseHeaders.set("content-length", String(payload.byteLength));
        return new Response(new Uint8Array(payload), { status, headers: responseHeaders });
    }

    const responseBytes = Number(upstream.headers["content-length"] || 0);
    db.prepare("INSERT INTO ai_usage (user_id, host, method, status, request_bytes, response_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        user.id,
        target.host,
        c.req.method,
        status,
        body?.byteLength || 0,
        responseBytes,
        new Date().toISOString(),
    );

    const webStream = Readable.toWeb(upstream) as ReadableStream<Uint8Array>;
    return new Response(webStream, { status, headers: responseHeaders });
});
