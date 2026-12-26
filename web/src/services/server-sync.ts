import localforage from "localforage";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";
import { useUserStore } from "@/stores/use-user-store";

function isSignedIn() {
    return Boolean(useUserStore.getState().user);
}

export type ServerProject = { id: string; title: string; data: unknown; updatedAt: string; deletedAt: string | null };
export type ServerLog = { id: string; data: unknown; updatedAt: string; deletedAt: string | null };
export type ServerAsset = { id: string; data: unknown; updatedAt: string; deletedAt: string | null };

let canvasPushTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** Upload a single canvas project (title + full JSON data), debounced per project id. */
export function scheduleProjectPush(projectId: string, snapshot: () => { title: string; data: unknown } | null) {
    if (!isSignedIn()) return;
    const timer = canvasPushTimers.get(projectId);
    if (timer) clearTimeout(timer);
    canvasPushTimers.set(
        projectId,
        setTimeout(() => {
            canvasPushTimers.delete(projectId);
            if (!isSignedIn()) return;
            const payload = snapshot();
            if (!payload) return;
            void serverFetch(`/api/canvas/projects/${projectId}`, serverJsonInit("PUT", { project: payload })).catch(() => undefined);
        }, 800),
    );
}

export async function fetchServerProjects() {
    const data = await serverFetch<{ projects: ServerProject[] }>("/api/canvas/projects");
    return data.projects;
}

export async function pushProjectImmediate(project: { id: string; title: string; data: unknown }) {
    if (!isSignedIn()) return;
    await serverFetch(`/api/canvas/projects/${project.id}`, serverJsonInit("PUT", { project: { title: project.title, data: project.data } }));
}

export async function deleteServerProject(id: string) {
    if (!isSignedIn()) return;
    await serverFetch(`/api/canvas/projects/${id}`, { method: "DELETE" }).catch(() => undefined);
}

const logPushTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** Persist a generation log to the server, debounced; snapshot is read at flush time. */
export function scheduleLogPush(domain: "image" | "video", logId: string, snapshot: () => unknown) {
    if (!isSignedIn()) return;
    const key = `${domain}:${logId}`;
    const timer = logPushTimers.get(key);
    if (timer) clearTimeout(timer);
    logPushTimers.set(
        key,
        setTimeout(() => {
            logPushTimers.delete(key);
            if (!isSignedIn()) return;
            void serverFetch(`/api/logs/${domain}/${logId}`, serverJsonInit("PUT", { log: snapshot() })).catch(() => undefined);
        }, 800),
    );
}

export function scheduleLogDelete(domain: "image" | "video", logId: string) {
    if (!isSignedIn()) return;
    void serverFetch(`/api/logs/${domain}/${logId}`, { method: "DELETE" }).catch(() => undefined);
}

export async function fetchServerLogs(domain: "image" | "video") {
    const data = await serverFetch<{ logs: ServerLog[] }>(`/api/logs/${domain}`);
    return data.logs;
}

const assetPushTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleAssetPush(assetId: string, snapshot: () => unknown) {
    if (!isSignedIn()) return;
    const timer = assetPushTimers.get(assetId);
    if (timer) clearTimeout(timer);
    assetPushTimers.set(
        assetId,
        setTimeout(() => {
            assetPushTimers.delete(assetId);
            if (!isSignedIn()) return;
            void serverFetch(`/api/assets/${assetId}`, serverJsonInit("PUT", { asset: snapshot() })).catch(() => undefined);
        }, 800),
    );
}

export function scheduleAssetDelete(assetId: string) {
    if (!isSignedIn()) return;
    void serverFetch(`/api/assets/${assetId}`, { method: "DELETE" }).catch(() => undefined);
}

export async function fetchServerAssets() {
    const data = await serverFetch<{ assets: ServerAsset[] }>("/api/assets");
    return data.assets;
}

/** Upload one blob to the server, content-addressed; returns the file id. */
export async function uploadServerFile(blob: Blob) {
    const data = await serverFetch<{ fileId: string; size: number }>("/api/assets/files", {
        method: "POST",
        body: blob,
        headers: { "Content-Type": blob.type || "application/octet-stream" },
    });
    return data.fileId;
}

export function serverFileUrl(fileId: string) {
    return `/api/files/${fileId}`;
}

export async function downloadServerFile(fileId: string) {
    const response = await fetch(serverFileUrl(fileId), { credentials: "include" });
    if (!response.ok) throw new Error("file-download-failed");
    return response.blob();
}

/**
 * Serialize an asset for server upload: local blob references become server file ids.
 * `files` maps a role ("image" | "video" | "cover") to a file id so deletion can free them.
 */
export async function serializeAssetForServer(asset: unknown, resolveBlob: (storageKey: string) => Promise<Blob | null>) {
    const clone = JSON.parse(JSON.stringify(asset)) as Record<string, unknown>;
    const files: Record<string, string> = {};
    const kind = (clone as { kind?: string }).kind;
    const data = (clone as { data?: Record<string, unknown> }).data;
    const upload = async (storageKey: string, role: string) => {
        try {
            const blob = await resolveBlob(storageKey);
            if (!blob) return;
            files[role] = await uploadServerFile(blob);
        } catch {
            // Skip files the server rejects; the rest of the asset still syncs.
        }
    };
    if (kind === "image" && data && typeof data.storageKey === "string") {
        await upload(data.storageKey, "image");
    }
    if (kind === "video" && data && typeof data.storageKey === "string") {
        await upload(data.storageKey, "video");
    }
    if (typeof (clone as { coverStorageKey?: string }).coverStorageKey === "string") {
        await upload((clone as { coverStorageKey: string }).coverStorageKey, "cover");
    }
    if (data && typeof data.dataUrl === "string" && data.dataUrl.startsWith("blob:")) data.dataUrl = "";
    if (data && typeof data.url === "string" && data.url.startsWith("blob:")) data.url = "";
    clone.files = files;
    return clone;
}

// ---------------------------------------------------------------------------
// Local storageKey → server fileId mapping.
//
// Canvas nodes and generation logs reference blobs by local storageKey
// ("image:xxx" / "video:xxx"). To make those blobs loadable on any device, the
// blob is uploaded once in the background after a local write, and the mapping
// is persisted; readers fall back to `/api/files/:fileId` on a local miss.
// ---------------------------------------------------------------------------

const fileMapStore = localforage.createInstance({ name: "infinite-canvas", storeName: "server_file_map" });
const serverFileIds = new Map<string, string>();
let fileMapLoaded = false;

async function loadFileMap() {
    if (fileMapLoaded) return;
    fileMapLoaded = true;
    try {
        await fileMapStore.iterate<string, void>((fileId, storageKey) => {
            serverFileIds.set(storageKey, fileId);
        });
    } catch {
        fileMapLoaded = false;
    }
}

/** Record the server file id for a local storageKey (persisted in IndexedDB). */
export async function rememberServerFileId(storageKey: string, fileId: string) {
    serverFileIds.set(storageKey, fileId);
    try {
        await fileMapStore.setItem(storageKey, fileId);
    } catch {
        // In-memory mapping still works for this session.
    }
}

export function serverFileIdFor(storageKey: string) {
    return serverFileIds.get(storageKey);
}

/** Cancel all pending debounced pushes and clear cached server file mappings (used on logout / account switch). */
export async function clearServerSyncCaches() {
    for (const timer of canvasPushTimers.values()) clearTimeout(timer);
    canvasPushTimers.clear();
    for (const timer of logPushTimers.values()) clearTimeout(timer);
    logPushTimers.clear();
    for (const timer of assetPushTimers.values()) clearTimeout(timer);
    assetPushTimers.clear();
    uploadInFlight.clear();
    serverFileIds.clear();
    fileMapLoaded = false;
    try {
        await fileMapStore.clear();
    } catch {
        // Ignore storage errors on logout.
    }
}

/** Upload a blob for a local storageKey and remember the mapping (deduped per key). */
const uploadInFlight = new Map<string, Promise<void>>();
export function uploadFileForStorageKey(storageKey: string, getBlob: () => Promise<Blob | null>) {
    if (!isSignedIn()) return Promise.resolve();
    if (serverFileIds.has(storageKey)) return Promise.resolve();
    const pending = uploadInFlight.get(storageKey);
    if (pending) return pending;
    const task = (async () => {
        await loadFileMap();
        if (serverFileIds.has(storageKey)) return;
        const blob = await getBlob();
        if (!blob) return;
        const fileId = await uploadServerFile(blob);
        await rememberServerFileId(storageKey, fileId);
    })()
        .catch(() => undefined)
        .finally(() => uploadInFlight.delete(storageKey));
    uploadInFlight.set(storageKey, task);
    return task;
}

/** Fetch the blob behind a storageKey from the server; null when unknown or unavailable. */
export async function fetchServerBlobForStorageKey(storageKey: string) {
    await loadFileMap();
    const fileId = serverFileIds.get(storageKey);
    if (!fileId) return null;
    try {
        return await downloadServerFile(fileId);
    } catch {
        return null;
    }
}

/**
 * One-time migration: when the server has no projects/assets/logs for this user but the
 * local device does, push everything up so the account is usable from other devices.
 * Returns the counts pushed, or null when the server already has data.
 */
export async function migrateLocalDataToServer() {
    const [{ useCanvasStore }, { useAssetStore }, { default: localforageCore }] = await Promise.all([
        import("@/stores/canvas/use-canvas-store"),
        import("@/stores/use-asset-store"),
        import("localforage"),
    ]);
    const [serverProjects, serverAssets, imageLogs, videoLogs] = await Promise.all([
        fetchServerProjects().catch(() => null),
        fetchServerAssets().catch(() => null),
        fetchServerLogs("image").catch(() => null),
        fetchServerLogs("video").catch(() => null),
    ]);
    if (!serverProjects || !serverAssets || !imageLogs || !videoLogs) return null;
    const serverHasData = serverProjects.length > 0 || serverAssets.length > 0 || imageLogs.length > 0 || videoLogs.length > 0;
    if (serverHasData) return null;

    const canvasState = useCanvasStore.getState();
    let projects = 0;
    for (const project of canvasState.projects) {
        const { title, nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport, createdAt, updatedAt } = project;
        try {
            await pushProjectImmediate({ id: project.id, title, data: { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport, createdAt, updatedAt } });
            projects += 1;
        } catch {
            continue;
        }
    }

    const assetState = useAssetStore.getState();
    let assets = 0;
    const [{ getImageBlob }, { getMediaBlob }] = await Promise.all([import("@/services/image-storage"), import("@/services/file-storage")]);
    for (const asset of assetState.assets) {
        try {
            const payload = await serializeAssetForServer(asset, async (storageKey) => (await getImageBlob(storageKey)) || (await getMediaBlob(storageKey)));
            await serverFetch(`/api/assets/${asset.id}`, serverJsonInit("PUT", { asset: payload }));
            assets += 1;
        } catch {
            continue;
        }
    }

    let logs = 0;
    const imageLogStore = localforageCore.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
    const videoLogStore = localforageCore.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" });
    for (const [store, domain] of [[imageLogStore, "image"], [videoLogStore, "video"]] as const) {
        await store.iterate<unknown, void>(async (log, id) => {
            try {
                await serverFetch(`/api/logs/${domain}/${id}`, serverJsonInit("PUT", { log }));
                logs += 1;
            } catch {
                // Skip individual failures; migration is best-effort.
            }
        });
    }
    return { projects, assets, logs };
}
