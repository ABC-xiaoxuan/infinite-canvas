import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { logger } from "hono/logger";

import { pruneExpiredSessions } from "./db";
import { startBackupScheduler } from "./lib/backup";
import { requireAdmin, requireAuth, type AuthUser } from "./middleware/auth";
import { adminRoutes } from "./routes/admin";
import { aiRoutes } from "./routes/ai";
import { assetRoutes } from "./routes/assets";
import { authRoutes } from "./routes/auth";
import { canvasRoutes } from "./routes/canvas";
import { configRoutes } from "./routes/config";
import { ecomRoutes } from "./routes/ecom";
import { fileRoutes } from "./routes/files";
import { logRoutes } from "./routes/logs";

const app = new Hono<{ Variables: { user: AuthUser } }>();

app.use("*", logger());

app.get("/api/health", (c) => c.json({ ok: true, data: { ok: true } }));

app.route("/api/auth", authRoutes);
app.route("/api/ecom", ecomRoutes);

app.use("/api/*", requireAuth);
app.route("/api/config", configRoutes);
app.route("/api/canvas", canvasRoutes);
app.route("/api/logs", logRoutes);
app.route("/api/assets", assetRoutes);
app.route("/api/files", fileRoutes);
app.route("/api/ai", aiRoutes);
app.use("/api/admin/*", requireAdmin);
app.route("/api/admin", adminRoutes);

pruneExpiredSessions();
setInterval(pruneExpiredSessions, 60 * 60 * 1000).unref();
startBackupScheduler();

const port = Number(process.env.PORT || 8787);
serve({ fetch: app.fetch, port, hostname: process.env.HOST || "0.0.0.0" }, (info) => {
    console.log(`[infinite-canvas-server] listening on http://${info.address}:${info.port}`);
});
