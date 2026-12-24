import localforage from "localforage";

import type { PlanMode, PlatformId, ShotRole, SuiteKind } from "@/lib/ecom/catalog";
import type { EcomInputImage, PlannedShot, PlannedShotStatus } from "@/lib/ecom/planner";
import type { SuiteDetail } from "@/services/api/ecom";

export type EcomStage = "input" | "analyzing" | "reviewing" | "generating" | "done";

type StoredImageEntry = {
    id: string;
    handle: string;
    name: string;
    type: string;
    lastModified: number;
    blob: Blob;
};

type StoredShotEntry = {
    id: string;
    index: number;
    shotRole: ShotRole;
    assetType: string;
    displayName: string;
    headline: string;
    subheadline: string;
    size: string;
    pixelProtected: boolean;
    prompt: string;
    status: PlannedShotStatus;
    blob?: Blob;
    width?: number;
    height?: number;
    error?: string;
};

export type EcomWorkspaceState = {
    stage: EcomStage;
    productImages: EcomInputImage[];
    styleRefs: EcomInputImage[];
    suiteKind: SuiteKind;
    planMode: PlanMode;
    platform: PlatformId;
    requirement: string;
    copyLanguage: string;
    size: string;
    count: number;
    concurrency: number;
    expertMode: boolean;
    pixelProtected: boolean;
    selectedTemplateIds: string[];
    selectedSuite: SuiteDetail | null;
    selectedSuiteShotIds: string[];
    productSummary: string;
    campaignStyleLock: string;
    shots: PlannedShot[];
    selectedShotIds: string[];
};

type StoredWorkspacePayload = {
    version: 1;
    updatedAt: number;
    stage: Exclude<EcomStage, "analyzing" | "generating">;
    productImages: StoredImageEntry[];
    styleRefs: StoredImageEntry[];
    suiteKind: SuiteKind;
    planMode: PlanMode;
    platform: PlatformId;
    requirement: string;
    copyLanguage: string;
    size: string;
    count: number;
    concurrency: number;
    expertMode: boolean;
    pixelProtected: boolean;
    selectedTemplateIds: string[];
    selectedSuite: SuiteDetail | null;
    selectedSuiteShotIds: string[];
    productSummary: string;
    campaignStyleLock: string;
    shots: StoredShotEntry[];
    selectedShotIds: string[];
};

export type EcomHistoryItem = {
    id: string;
    updatedAt: number;
    title: string;
    suiteKind: SuiteKind;
    platform: PlatformId;
    totalShots: number;
    successShots: number;
    coverBlob?: Blob;
    payload: StoredWorkspacePayload;
};

const DRAFT_KEY = "active_draft_v1";
const HISTORY_KEY = "recent_history_v1";
const MAX_HISTORY_ITEMS = 5;

const ecomStore = localforage.createInstance({
    name: "infinite-canvas",
    storeName: "ecom_suite_workspace",
});

function toStoredImage(img: EcomInputImage): StoredImageEntry {
    return {
        id: img.id,
        handle: img.handle,
        name: img.file.name || `${img.handle}.png`,
        type: img.file.type || "image/png",
        lastModified: img.file.lastModified || Date.now(),
        blob: img.file,
    };
}

function fromStoredImage(entry: StoredImageEntry): EcomInputImage {
    const file =
        entry.blob instanceof File
            ? entry.blob
            : new File([entry.blob], entry.name, {
                  type: entry.type || entry.blob.type || "image/png",
                  lastModified: entry.lastModified || Date.now(),
              });
    return {
        id: entry.id,
        handle: entry.handle,
        file,
        url: URL.createObjectURL(file),
    };
}

function toStoredShot(shot: PlannedShot): StoredShotEntry {
    const normalizedStatus: PlannedShotStatus = shot.status === "running" ? (shot.blob ? "success" : "pending") : shot.status;
    return {
        id: shot.id,
        index: shot.index,
        shotRole: shot.shotRole,
        assetType: shot.assetType,
        displayName: shot.displayName,
        headline: shot.headline,
        subheadline: shot.subheadline,
        size: shot.size,
        pixelProtected: shot.pixelProtected,
        prompt: shot.prompt,
        status: normalizedStatus,
        blob: shot.blob,
        width: shot.width,
        height: shot.height,
        error: shot.error,
    };
}

function fromStoredShot(entry: StoredShotEntry): PlannedShot {
    return {
        id: entry.id,
        index: entry.index,
        shotRole: entry.shotRole,
        assetType: entry.assetType,
        displayName: entry.displayName,
        headline: entry.headline,
        subheadline: entry.subheadline,
        size: entry.size,
        pixelProtected: entry.pixelProtected,
        prompt: entry.prompt,
        status: entry.status === "running" ? "pending" : entry.status,
        blob: entry.blob,
        url: entry.blob ? URL.createObjectURL(entry.blob) : undefined,
        width: entry.width,
        height: entry.height,
        error: entry.error,
    };
}

function normalizeStageForStorage(stage: EcomStage, shots: PlannedShot[]): Exclude<EcomStage, "analyzing" | "generating"> {
    if (stage === "analyzing") return shots.length ? "reviewing" : "input";
    if (stage === "generating") return "done";
    return stage;
}

function buildPayload(state: EcomWorkspaceState): StoredWorkspacePayload {
    return {
        version: 1,
        updatedAt: Date.now(),
        stage: normalizeStageForStorage(state.stage, state.shots),
        productImages: state.productImages.map(toStoredImage),
        styleRefs: state.styleRefs.map(toStoredImage),
        suiteKind: state.suiteKind,
        planMode: state.planMode,
        platform: state.platform,
        requirement: state.requirement,
        copyLanguage: state.copyLanguage,
        size: state.size,
        count: state.count,
        concurrency: state.concurrency,
        expertMode: state.expertMode,
        pixelProtected: state.pixelProtected,
        selectedTemplateIds: state.selectedTemplateIds,
        selectedSuite: state.selectedSuite,
        selectedSuiteShotIds: state.selectedSuiteShotIds,
        productSummary: state.productSummary,
        campaignStyleLock: state.campaignStyleLock,
        shots: state.shots.map(toStoredShot),
        selectedShotIds: state.selectedShotIds,
    };
}

export function hydrateWorkspacePayload(payload: StoredWorkspacePayload): EcomWorkspaceState {
    return {
        stage: payload.stage,
        productImages: (payload.productImages || []).map(fromStoredImage),
        styleRefs: (payload.styleRefs || []).map(fromStoredImage),
        suiteKind: payload.suiteKind || "main",
        planMode: payload.planMode || "ai",
        platform: payload.platform || "AUTO",
        requirement: payload.requirement || "",
        copyLanguage: payload.copyLanguage || "zh-Hans",
        size: payload.size || "1:1",
        count: payload.count || 6,
        concurrency: payload.concurrency || 2,
        expertMode: Boolean(payload.expertMode),
        pixelProtected: payload.pixelProtected !== false,
        selectedTemplateIds: payload.selectedTemplateIds || ["hero-image", "detail-macro", "lifestyle-scene", "infographic"],
        selectedSuite: payload.selectedSuite || null,
        selectedSuiteShotIds: payload.selectedSuiteShotIds || [],
        productSummary: payload.productSummary || "",
        campaignStyleLock: payload.campaignStyleLock || "",
        shots: (payload.shots || []).map(fromStoredShot),
        selectedShotIds: payload.selectedShotIds || [],
    };
}

export async function saveActiveDraft(state: EcomWorkspaceState) {
    const isEmpty = !state.productImages.length && !state.styleRefs.length && !state.shots.length && !state.requirement.trim();
    if (isEmpty) {
        await ecomStore.removeItem(DRAFT_KEY);
        return;
    }
    await ecomStore.setItem(DRAFT_KEY, buildPayload(state));
}

export async function loadActiveDraft(): Promise<{ state: EcomWorkspaceState; updatedAt: number } | null> {
    const payload = await ecomStore.getItem<StoredWorkspacePayload>(DRAFT_KEY);
    if (!payload || payload.version !== 1) return null;
    return { state: hydrateWorkspacePayload(payload), updatedAt: payload.updatedAt };
}

export async function clearActiveDraft() {
    await ecomStore.removeItem(DRAFT_KEY);
}

export async function saveHistorySnapshot(state: EcomWorkspaceState) {
    if (!state.shots.length) return;
    const payload = buildPayload(state);
    const successShots = payload.shots.filter((shot) => shot.status === "success" && shot.blob);
    const coverBlob = successShots[0]?.blob || payload.productImages[0]?.blob;
    const rawTitle = state.productSummary.trim() || state.requirement.trim() || state.selectedSuite?.name || (state.suiteKind === "main" ? "商品主图组" : "商品详情图组");
    const title = rawTitle.replace(/\s+/g, " ").slice(0, 36);

    const existing = (await ecomStore.getItem<EcomHistoryItem[]>(HISTORY_KEY)) || [];
    const signature = `${title}:${payload.shots.length}:${payload.suiteKind}`;
    const filtered = existing.filter((item) => `${item.title}:${item.totalShots}:${item.suiteKind}` !== signature);

    const nextItem: EcomHistoryItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        updatedAt: payload.updatedAt,
        title,
        suiteKind: payload.suiteKind,
        platform: payload.platform,
        totalShots: payload.shots.length,
        successShots: successShots.length,
        coverBlob,
        payload,
    };

    const next = [nextItem, ...filtered].slice(0, MAX_HISTORY_ITEMS);
    await ecomStore.setItem(HISTORY_KEY, next);
}

export async function loadHistorySnapshots(): Promise<EcomHistoryItem[]> {
    return (await ecomStore.getItem<EcomHistoryItem[]>(HISTORY_KEY)) || [];
}

export async function removeHistorySnapshot(id: string): Promise<EcomHistoryItem[]> {
    const existing = (await ecomStore.getItem<EcomHistoryItem[]>(HISTORY_KEY)) || [];
    const next = existing.filter((item) => item.id !== id);
    await ecomStore.setItem(HISTORY_KEY, next);
    return next;
}
