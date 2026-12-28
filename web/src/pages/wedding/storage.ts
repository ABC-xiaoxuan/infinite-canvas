import localforage from "localforage";

import type {
    PlannedWeddingFrame,
    PlannedWeddingFrameStatus,
    WeddingPlanMode,
    WeddingRefImage,
    WeddingSubjectMode,
} from "@/lib/wedding/planner";
import type { WeddingStyleId } from "@/lib/wedding/styles";

export type WeddingStage = "browse" | "reviewing" | "generating" | "done";

type StoredRefEntry = {
    id: string;
    role: "personA" | "personB" | "pet";
    label: string;
    name: string;
    type: string;
    lastModified: number;
    blob: Blob;
};

type StoredFrameEntry = Omit<PlannedWeddingFrame, "url">;

export type WeddingWorkspaceState = {
    stage: WeddingStage;
    styleId: WeddingStyleId;
    subjectMode: WeddingSubjectMode;
    planMode: WeddingPlanMode;
    size: string;
    count: number;
    concurrency: number;
    customNotes: string;
    brief: string;
    refs: WeddingRefImage[];
    frames: PlannedWeddingFrame[];
    selectedFrameIds: string[];
};

type StoredWeddingPayload = {
    version: 1;
    updatedAt: number;
    stage: Exclude<WeddingStage, "generating">;
    styleId: WeddingStyleId;
    subjectMode: WeddingSubjectMode;
    planMode: WeddingPlanMode;
    size: string;
    count: number;
    concurrency: number;
    customNotes: string;
    brief: string;
    refs: StoredRefEntry[];
    frames: StoredFrameEntry[];
    selectedFrameIds: string[];
};

export type WeddingHistoryItem = {
    id: string;
    updatedAt: number;
    title: string;
    styleId: WeddingStyleId;
    totalFrames: number;
    successFrames: number;
    coverBlob?: Blob;
    payload: StoredWeddingPayload;
};

const DRAFT_KEY = "active_wedding_draft_v1";
const HISTORY_KEY = "wedding_history_v1";
const MAX_HISTORY_ITEMS = 6;

const weddingStore = localforage.createInstance({
    name: "infinite-canvas",
    storeName: "wedding_studio_workspace",
});

function toStoredRef(ref: WeddingRefImage): StoredRefEntry {
    return {
        id: ref.id,
        role: ref.role,
        label: ref.label,
        name: ref.file.name || `${ref.role}.jpg`,
        type: ref.file.type || "image/jpeg",
        lastModified: ref.file.lastModified || Date.now(),
        blob: ref.file,
    };
}

function fromStoredRef(entry: StoredRefEntry): WeddingRefImage {
    const file =
        entry.blob instanceof File
            ? entry.blob
            : new File([entry.blob], entry.name, {
                  type: entry.type || entry.blob.type || "image/jpeg",
                  lastModified: entry.lastModified || Date.now(),
              });
    return {
        id: entry.id,
        role: entry.role,
        label: entry.label,
        file,
        url: URL.createObjectURL(file),
    };
}

function toStoredFrame(frame: PlannedWeddingFrame): StoredFrameEntry {
    const status: PlannedWeddingFrameStatus = frame.status === "running" ? (frame.blob ? "success" : "pending") : frame.status;
    return {
        id: frame.id,
        index: frame.index,
        storyBeat: frame.storyBeat,
        shotCategory: frame.shotCategory,
        shotSizeLabel: frame.shotSizeLabel,
        composition: frame.composition,
        action: frame.action,
        expression: frame.expression,
        camera: frame.camera,
        location: frame.location,
        isMoving: frame.isMoving,
        directCameraGaze: frame.directCameraGaze,
        soloSubject: frame.soloSubject,
        size: frame.size,
        prompt: frame.prompt,
        status,
        blob: frame.blob,
        width: frame.width,
        height: frame.height,
        error: frame.error,
    };
}

function fromStoredFrame(entry: StoredFrameEntry): PlannedWeddingFrame {
    return {
        ...entry,
        url: entry.blob ? URL.createObjectURL(entry.blob) : undefined,
    };
}

function serializeWorkspace(ws: WeddingWorkspaceState): StoredWeddingPayload {
    const stage: StoredWeddingPayload["stage"] = ws.stage === "generating" ? (ws.frames.some((f) => f.blob) ? "done" : "reviewing") : ws.stage;
    return {
        version: 1,
        updatedAt: Date.now(),
        stage,
        styleId: ws.styleId,
        subjectMode: ws.subjectMode,
        planMode: ws.planMode,
        size: ws.size,
        count: ws.count,
        concurrency: ws.concurrency,
        customNotes: ws.customNotes,
        brief: ws.brief,
        refs: ws.refs.map(toStoredRef),
        frames: ws.frames.map(toStoredFrame),
        selectedFrameIds: ws.selectedFrameIds,
    };
}

export function hydrateWeddingPayload(payload: StoredWeddingPayload): WeddingWorkspaceState {
    return {
        stage: payload.stage,
        styleId: payload.styleId,
        subjectMode: payload.subjectMode,
        planMode: payload.planMode,
        size: payload.size,
        count: payload.count,
        concurrency: payload.concurrency,
        customNotes: payload.customNotes,
        brief: payload.brief,
        refs: (payload.refs || []).map(fromStoredRef),
        frames: (payload.frames || []).map(fromStoredFrame),
        selectedFrameIds: payload.selectedFrameIds || [],
    };
}

export async function saveWeddingDraft(ws: WeddingWorkspaceState): Promise<void> {
    if (!ws.refs.length && !ws.frames.length && !ws.customNotes.trim()) {
        await weddingStore.removeItem(DRAFT_KEY);
        return;
    }
    await weddingStore.setItem(DRAFT_KEY, serializeWorkspace(ws));
}

export async function loadWeddingDraft(): Promise<{ state: WeddingWorkspaceState; updatedAt: number } | null> {
    try {
        const raw = await weddingStore.getItem<StoredWeddingPayload>(DRAFT_KEY);
        if (!raw || raw.version !== 1) return null;
        return { state: hydrateWeddingPayload(raw), updatedAt: raw.updatedAt };
    } catch {
        return null;
    }
}

export async function clearWeddingDraft(): Promise<void> {
    await weddingStore.removeItem(DRAFT_KEY);
}

export async function loadWeddingHistory(): Promise<WeddingHistoryItem[]> {
    try {
        const raw = await weddingStore.getItem<WeddingHistoryItem[]>(HISTORY_KEY);
        return Array.isArray(raw) ? raw : [];
    } catch {
        return [];
    }
}

export async function saveWeddingHistorySnapshot(ws: WeddingWorkspaceState, title: string): Promise<WeddingHistoryItem | null> {
    const succeeded = ws.frames.filter((f) => f.status === "success" && f.blob);
    if (!succeeded.length) return null;
    const payload = serializeWorkspace(ws);
    const entry: WeddingHistoryItem = {
        id: `wed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        updatedAt: payload.updatedAt,
        title: title.trim() || "AI 婚纱照",
        styleId: ws.styleId,
        totalFrames: ws.frames.length,
        successFrames: succeeded.length,
        coverBlob: succeeded[0].blob,
        payload,
    };
    const existing = await loadWeddingHistory();
    const deduped = existing.filter((item) => !(item.title === entry.title && Date.now() - item.updatedAt < 120_000));
    const next = [entry, ...deduped].slice(0, MAX_HISTORY_ITEMS);
    await weddingStore.setItem(HISTORY_KEY, next);
    return entry;
}

export async function removeWeddingHistory(id: string): Promise<void> {
    const existing = await loadWeddingHistory();
    await weddingStore.setItem(
        HISTORY_KEY,
        existing.filter((item) => item.id !== id),
    );
}
