import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import { localForageStorage } from "@/lib/localforage-storage";
import { cleanupUnusedImages, ensureImagePreview, getImageBlob, previewUrlFor, resolveImageUrl, uploadImage } from "@/services/image-storage";
import { cleanupUnusedMedia, getMediaBlob, resolveMediaUrl } from "@/services/file-storage";
import { scheduleAssetDelete, scheduleAssetPush, serializeAssetForServer } from "@/services/server-sync";

export type AssetKind = "text" | "image" | "video";
export type TextAsset = AssetBase<"text"> & { data: { content: string } };
export type ImageAsset = AssetBase<"image"> & { data: { dataUrl: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type VideoAsset = AssetBase<"video"> & { data: { url: string; storageKey?: string; width: number; height: number; bytes: number; mimeType: string } };
export type Asset = TextAsset | ImageAsset | VideoAsset;

type AssetBase<T extends AssetKind> = {
    id: string;
    kind: T;
    title: string;
    coverUrl: string;
    tags: string[];
    source?: string;
    note?: string;
    createdAt: string;
    updatedAt: string;
    metadata?: Record<string, unknown>;
};

type AssetStore = {
    hydrated: boolean;
    assets: Asset[];
    addAsset: (asset: Omit<Asset, "id" | "createdAt" | "updatedAt">) => string;
    updateAsset: (id: string, patch: Partial<Omit<Asset, "id" | "createdAt">>) => void;
    removeAsset: (id: string) => void;
    replaceAssets: (assets: Asset[]) => void;
    cleanupImages: (extra?: unknown) => void;
    /** Pull server assets once after login; server version wins when newer. */
    syncFromServer: () => Promise<void>;
    /** Clear local assets and persisted storage (used on logout or switching accounts). */
    resetLocalState: () => Promise<void>;
};

// 卡片用缩略图渲染，自定义封面（远程地址或单独上传的封面）保持原样。
export function assetCoverUrl(asset: Asset) {
    const own = asset.kind === "image" ? asset.data.dataUrl : "";
    const cover = asset.coverUrl || own;
    return asset.kind === "image" && cover === own ? previewUrlFor(asset.data.storageKey) || cover : cover;
}

const ASSET_STORE_KEY = "infinite-canvas:asset_store";

/** Fire-and-forget server upload for one asset (metadata + files), debounced per id. */
function pushAsset(get: () => AssetStore, id: string) {
    scheduleAssetPush(id, () => {
        const asset = get().assets.find((item) => item.id === id);
        if (!asset) return null;
        return serializeAssetForServer(asset, async (storageKey) => (await getImageBlob(storageKey)) || (await getMediaBlob(storageKey)));
    });
}

const assetStorage: PersistStorage<AssetStore> = {
    getItem: async (name) => {
        const value = await localForageStorage.getItem(name);
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<AssetStore>;
        parsed.state.assets = await Promise.all(
            parsed.state.assets.map(async (asset) => {
                if (asset.kind === "video" && asset.data.storageKey) return { ...asset, data: { ...asset.data, url: await resolveMediaUrl(asset.data.storageKey, asset.data.url) } };
                if (asset.kind !== "image") return asset;
                if (asset.data.storageKey) {
                    void ensureImagePreview(asset.data.storageKey);
                    return {
                        ...asset,
                        coverUrl: asset.coverUrl.startsWith("blob:") ? await resolveImageUrl(asset.data.storageKey, asset.coverUrl) : asset.coverUrl,
                        data: { ...asset.data, dataUrl: await resolveImageUrl(asset.data.storageKey, asset.data.dataUrl) },
                    };
                }
                if (!asset.data.dataUrl.startsWith("data:image/")) return asset;
                const image = await uploadImage(asset.data.dataUrl);
                return { ...asset, coverUrl: asset.coverUrl.startsWith("data:image/") ? image.url : asset.coverUrl, data: { ...asset.data, dataUrl: image.url, storageKey: image.storageKey, bytes: image.bytes, mimeType: image.mimeType } };
            }),
        );
        return parsed;
    },
    setItem: (name, value) => localForageStorage.setItem(name, JSON.stringify(value)),
    removeItem: (name) => localForageStorage.removeItem(name),
};

export const useAssetStore = create<AssetStore>()(
    persist(
        (set, get) => ({
            hydrated: false,
            assets: [],
            addAsset: (asset) => {
                const now = new Date().toISOString();
                const id = nanoid();
                set((state) => ({ assets: [{ ...asset, id, createdAt: now, updatedAt: now } as Asset, ...state.assets] }));
                pushAsset(get, id);
                return id;
            },
            updateAsset: (id, patch) => {
                set((state) => ({
                    assets: state.assets.map((asset) => (asset.id === id ? ({ ...asset, ...patch, updatedAt: new Date().toISOString() } as Asset) : asset)),
                }));
                pushAsset(get, id);
            },
            removeAsset: (id) => {
                set((state) => {
                    const assets = state.assets.filter((asset) => asset.id !== id);
                    get().cleanupImages({ assets });
                    return { assets };
                });
                scheduleAssetDelete(id);
            },
            replaceAssets: (assets) => set({ assets }),
            syncFromServer: async () => {
                try {
                    const { fetchServerAssets } = await import("@/services/server-sync");
                    const serverAssets = await fetchServerAssets();
                    const state = get();
                    const live = new Map<string, { id: string; data: unknown; updatedAt: string }>();
                    for (const item of serverAssets) {
                        if (!item.deletedAt) live.set(item.id, item);
                    }
                    const deletedIds = new Set(serverAssets.filter((item) => item.deletedAt).map((item) => item.id));
                    const merged = [
                        ...state.assets.map((asset) => {
                            const remote = live.get(asset.id);
                            if (!remote) return deletedIds.has(asset.id) ? null : asset;
                            const remoteData = remote.data as Partial<Asset> | undefined;
                            const remoteUpdatedAt = remoteData?.updatedAt || remote.updatedAt;
                            return remoteUpdatedAt > asset.updatedAt && remoteData ? ({ ...remoteData, id: asset.id } as Asset) : asset;
                        }).filter((asset): asset is Asset => Boolean(asset)),
                        ...[...live.values()]
                            .filter((remote) => !state.assets.some((asset) => asset.id === remote.id))
                            .map((remote) => ({ ...(remote.data as Partial<Asset>), id: remote.id } as Asset)),
                    ];
                    set({ assets: merged });
                    for (const asset of merged) {
                        if (!serverAssets.some((item) => item.id === asset.id)) pushAsset(get, asset.id);
                    }
                } catch {
                    // Server unreachable: keep local assets as-is.
                }
            },
            cleanupImages: (extra) => {
                window.setTimeout(async () => {
                    const { useCanvasStore } = await import("@/stores/canvas/use-canvas-store");
                    await cleanupUnusedImages({ assets: get().assets, projects: useCanvasStore.getState().projects, extra });
                    await cleanupUnusedMedia({ assets: get().assets, projects: useCanvasStore.getState().projects, extra });
                }, 0);
            },
            resetLocalState: async () => {
                set({ assets: [] });
                try {
                    await localForageStorage.removeItem(ASSET_STORE_KEY);
                } catch {
                    // Ignore storage errors.
                }
            },
        }),
        {
            name: ASSET_STORE_KEY,
            storage: assetStorage,
            partialize: (state) => ({ assets: state.assets }) as StorageValue<AssetStore>["state"],
            onRehydrateStorage: () => () => {
                useAssetStore.setState({ hydrated: true });
            },
        },
    ),
);
