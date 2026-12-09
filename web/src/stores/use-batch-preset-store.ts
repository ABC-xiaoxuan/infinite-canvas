import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { nanoid } from "nanoid";

import { localForageStorage } from "@/lib/localforage-storage";
import { BUILTIN_PRESETS, type BatchPreset } from "@/lib/batch/presets";

type BatchPresetStore = {
    customPresets: BatchPreset[];
    savePreset: (preset: BatchPreset) => string;
    deletePreset: (id: string) => void;
};

export const useBatchPresetStore = create<BatchPresetStore>()(
    persist(
        (set) => ({
            customPresets: [],
            savePreset: (preset) => {
                const id = preset.builtin || !preset.id ? `custom-${nanoid(8)}` : preset.id;
                const next = { ...structuredClone(preset), id, builtin: false };
                set((state) => ({ customPresets: state.customPresets.some((item) => item.id === id) ? state.customPresets.map((item) => (item.id === id ? next : item)) : [...state.customPresets, next] }));
                return id;
            },
            deletePreset: (id) => set((state) => ({ customPresets: state.customPresets.filter((item) => item.id !== id) })),
        }),
        { name: "infinite-canvas:batch_presets", storage: createJSONStorage(() => localForageStorage) },
    ),
);

export function useAllBatchPresets() {
    const custom = useBatchPresetStore((state) => state.customPresets);
    return [...BUILTIN_PRESETS, ...custom];
}
