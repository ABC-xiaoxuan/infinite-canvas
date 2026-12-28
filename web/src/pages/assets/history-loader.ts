import localforage from "localforage";

import { loadHistorySnapshots } from "@/pages/ecom/storage";
import { loadWeddingHistory } from "@/pages/wedding/storage";
import { ensureImagePreview, getImageBlob, previewUrlFor, resolveImageUrl } from "@/services/image-storage";
import { getMediaBlob, resolveMediaUrl } from "@/services/file-storage";
import { fetchServerLogs } from "@/services/server-sync";
import type { CanvasProject } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType } from "@/types/canvas";

export type HistorySource = "image" | "video" | "ecom" | "wedding" | "canvas";

export type UnifiedHistoryItem = {
    id: string;
    source: HistorySource;
    kind: "image" | "video";
    title: string;
    prompt: string;
    createdAt: number;
    width?: number;
    height?: number;
    bytes?: number;
    mimeType?: string;
    storageKey?: string;
    dataUrl?: string;
    videoUrl?: string;
    blob?: Blob;
    objectUrl?: string;
    canvasProjectId?: string;
    metaTag?: string;
};

type RawImageLog = {
    id: string;
    createdAt?: number;
    title?: string;
    prompt?: string;
    size?: string;
    images?: Array<{
        id?: string;
        dataUrl?: string;
        storageKey?: string;
        width?: number;
        height?: number;
        bytes?: number;
        mimeType?: string;
    }>;
};

type RawVideoLog = {
    id: string;
    createdAt?: number;
    title?: string;
    prompt?: string;
    size?: string;
    resolution?: string;
    seconds?: string;
    status?: string;
    video?: {
        id?: string;
        url?: string;
        storageKey?: string;
        width?: number;
        height?: number;
        bytes?: number;
        mimeType?: string;
    };
};

const imageLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" });
const videoLogStore = localforage.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" });

async function readLocalLogs<T>(store: LocalForage): Promise<T[]> {
    const out: T[] = [];
    try {
        await store.iterate<T, void>((value) => {
            if (value && typeof value === "object") out.push(value);
        });
    } catch {
        // Ignore IndexedDB errors.
    }
    return out;
}

export async function loadUnifiedHistory(params: {
    signedIn: boolean;
    canvasProjects: CanvasProject[];
}): Promise<{ items: UnifiedHistoryItem[]; revokeUrls: string[] }> {
    const items: UnifiedHistoryItem[] = [];
    const revokeUrls: string[] = [];

    // 1. 若已登录，先拉取云端生图/视频日志并与本地合并去重
    const [localImgLogs, localVidLogs, ecomHistory, weddingHistory, serverImgLogs, serverVidLogs] = await Promise.all([
        readLocalLogs<RawImageLog>(imageLogStore),
        readLocalLogs<RawVideoLog>(videoLogStore),
        loadHistorySnapshots().catch(() => []),
        loadWeddingHistory().catch(() => []),
        params.signedIn ? fetchServerLogs("image").catch(() => []) : Promise.resolve([]),
        params.signedIn ? fetchServerLogs("video").catch(() => []) : Promise.resolve([]),
    ]);

    const imgLogMap = new Map<string, RawImageLog>();
    for (const log of localImgLogs) {
        if (log?.id) imgLogMap.set(log.id, log);
    }
    for (const row of serverImgLogs) {
        if (row.deletedAt || !row.data || typeof row.data !== "object") continue;
        const log = row.data as RawImageLog;
        if (!imgLogMap.has(row.id)) {
            imgLogMap.set(row.id, { ...log, id: row.id });
        }
    }

    for (const log of imgLogMap.values()) {
        const createdAt = Number(log.createdAt) || Date.now();
        const images = Array.isArray(log.images) ? log.images : [];
        images.forEach((img, index) => {
            if (!img.storageKey && !img.dataUrl) return;
            if (img.storageKey) void ensureImagePreview(img.storageKey);
            items.push({
                id: `imglog-${log.id}-${img.id || index}`,
                source: "image",
                kind: "image",
                title: log.title || log.prompt?.slice(0, 20) || "生图作品",
                prompt: log.prompt || "",
                createdAt: createdAt - index,
                width: img.width,
                height: img.height,
                bytes: img.bytes,
                mimeType: img.mimeType || "image/png",
                storageKey: img.storageKey,
                dataUrl: img.dataUrl,
                metaTag: log.size || undefined,
            });
        });
    }

    // 2. 视频生成历史
    const vidLogMap = new Map<string, RawVideoLog>();
    for (const log of localVidLogs) {
        if (log?.id) vidLogMap.set(log.id, log);
    }
    for (const row of serverVidLogs) {
        if (row.deletedAt || !row.data || typeof row.data !== "object") continue;
        const log = row.data as RawVideoLog;
        if (!vidLogMap.has(row.id)) {
            vidLogMap.set(row.id, { ...log, id: row.id });
        }
    }

    for (const log of vidLogMap.values()) {
        const video = log.video;
        if (!video || (!video.url && !video.storageKey)) continue;
        let playableUrl = video.url || "";
        if (video.storageKey) {
            const resolved = await resolveMediaUrl(video.storageKey).catch(() => "");
            if (resolved) playableUrl = resolved;
        }
        items.push({
            id: `vidlog-${log.id}`,
            source: "video",
            kind: "video",
            title: log.title || log.prompt?.slice(0, 20) || "视频作品",
            prompt: log.prompt || "",
            createdAt: Number(log.createdAt) || Date.now(),
            width: video.width,
            height: video.height,
            bytes: video.bytes,
            mimeType: video.mimeType || "video/mp4",
            storageKey: video.storageKey,
            videoUrl: playableUrl,
            metaTag: [log.resolution ? `${log.resolution}p` : "", log.seconds ? `${log.seconds}s` : ""].filter(Boolean).join(" · ") || undefined,
        });
    }

    // 3. 商品套图历史（IndexedDB 本地任务中的成功成品图）
    for (const task of ecomHistory) {
        const shots = Array.isArray(task.payload?.shots) ? task.payload.shots : [];
        for (let idx = 0; idx < shots.length; idx += 1) {
            const shot = shots[idx];
            if (shot.status !== "success" || !shot.blob) continue;
            const objectUrl = URL.createObjectURL(shot.blob);
            revokeUrls.push(objectUrl);
            items.push({
                id: `ecom-${task.id}-${shot.id || idx}`,
                source: "ecom",
                kind: "image",
                title: `${task.title || "商品套图"} · ${shot.displayName}`,
                prompt: shot.prompt || "",
                createdAt: (task.updatedAt || Date.now()) - idx,
                width: shot.width,
                height: shot.height,
                bytes: shot.blob.size,
                mimeType: shot.blob.type || "image/png",
                blob: shot.blob,
                objectUrl,
                metaTag: shot.size || undefined,
            });
        }
    }

    // 3.5 AI 婚纱照历史（IndexedDB 本地任务中的成功成片）
    for (const task of weddingHistory) {
        const frames = Array.isArray(task.payload?.frames) ? task.payload.frames : [];
        for (let idx = 0; idx < frames.length; idx += 1) {
            const frame = frames[idx];
            if (frame.status !== "success" || !frame.blob) continue;
            const objectUrl = URL.createObjectURL(frame.blob);
            revokeUrls.push(objectUrl);
            items.push({
                id: `wedding-${task.id}-${frame.id || idx}`,
                source: "wedding",
                kind: "image",
                title: `${task.title || "AI 婚纱照"} · ${frame.storyBeat}`,
                prompt: frame.prompt || "",
                createdAt: (task.updatedAt || Date.now()) - idx,
                width: frame.width,
                height: frame.height,
                bytes: frame.blob.size,
                mimeType: frame.blob.type || "image/png",
                blob: frame.blob,
                objectUrl,
                metaTag: frame.shotSizeLabel || frame.size || undefined,
            });
        }
    }

    // 4. 无限画布中的图片/视频节点作品
    for (const project of params.canvasProjects) {
        const projectTs = new Date(project.updatedAt || project.createdAt || 0).getTime() || 0;
        const nodes = Array.isArray(project.nodes) ? project.nodes : [];
        nodes.forEach((node, idx) => {
            if (node.type === CanvasNodeType.Image) {
                const storageKey = typeof node.metadata?.storageKey === "string" ? node.metadata.storageKey : undefined;
                const content = typeof node.metadata?.content === "string" ? node.metadata.content : undefined;
                if (!storageKey && !content) return;
                if (storageKey) void ensureImagePreview(storageKey);
                items.push({
                    id: `canvas-${project.id}-${node.id}`,
                    source: "canvas",
                    kind: "image",
                    title: node.title || project.title || "画布图片",
                    prompt: typeof node.metadata?.prompt === "string" ? node.metadata.prompt : "",
                    createdAt: projectTs - idx,
                    width: typeof node.metadata?.naturalWidth === "number" ? node.metadata.naturalWidth : Math.round(node.width),
                    height: typeof node.metadata?.naturalHeight === "number" ? node.metadata.naturalHeight : Math.round(node.height),
                    mimeType: typeof node.metadata?.mimeType === "string" ? node.metadata.mimeType : "image/png",
                    storageKey,
                    dataUrl: content,
                    canvasProjectId: project.id,
                    metaTag: project.title ? project.title.slice(0, 12) : "无限画布",
                });
            }
        });
    }

    items.sort((a, b) => b.createdAt - a.createdAt);
    return { items, revokeUrls };
}

export function resolveHistoryThumbUrl(item: UnifiedHistoryItem): string {
    if (item.objectUrl) return item.objectUrl;
    if (item.storageKey) {
        const cached = previewUrlFor(item.storageKey);
        if (cached) return cached;
    }
    return item.dataUrl || "";
}

export async function readHistoryItemBlob(item: UnifiedHistoryItem): Promise<Blob | null> {
    if (item.blob) return item.blob;
    if (item.storageKey) {
        const stored = item.kind === "image" ? await getImageBlob(item.storageKey) : await getMediaBlob(item.storageKey);
        if (stored) return stored;
    }
    const resolvedUrl =
        item.kind === "image"
            ? (item.storageKey ? await resolveImageUrl(item.storageKey).catch(() => "") : "") || item.dataUrl || item.objectUrl
            : item.videoUrl;
    if (!resolvedUrl) return null;
    const response = await fetch(resolvedUrl);
    return response.ok ? response.blob() : null;
}
