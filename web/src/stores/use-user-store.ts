import { create } from "zustand";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";
import { syncConfigFromServer } from "@/stores/use-config-store";

/** Fire-and-forget data sync after login; each store pulls server state and merges. */
function syncStoresFromServer() {
    void syncConfigFromServer();
    void import("@/stores/canvas/use-canvas-store").then(({ useCanvasStore }) => useCanvasStore.getState().syncFromServer());
    void import("@/stores/use-asset-store").then(({ useAssetStore }) => useAssetStore.getState().syncFromServer());
    void import("@/services/server-sync").then(({ migrateLocalDataToServer }) => migrateLocalDataToServer());
}

export type SessionUser = {
    id: string;
    username: string;
    role: string;
};

type UserStore = {
    user: SessionUser | null;
    /** null = not yet checked, true/false = auth status known */
    authChecked: boolean;
    /** server /api/auth/status payload */
    serverStatus: { needsSetup: boolean; registrationOpen: boolean } | null;
    login: (username: string, password: string) => Promise<SessionUser>;
    register: (username: string, password: string, inviteCode: string) => Promise<void>;
    setupAdmin: (username: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    checkAuth: () => Promise<SessionUser | null>;
    fetchServerStatus: () => Promise<{ needsSetup: boolean; registrationOpen: boolean }>;
    clearSession: () => void;
};

export const useUserStore = create<UserStore>()((set) => ({
    user: null,
    authChecked: false,
    serverStatus: null,
    login: async (username, password) => {
        const data = await serverFetch<{ user: SessionUser }>("/api/auth/login", serverJsonInit("POST", { username, password }));
        set({ user: data.user, authChecked: true });
        syncStoresFromServer();
        return data.user;
    },
    register: async (username, password, inviteCode) => {
        await serverFetch("/api/auth/register", serverJsonInit("POST", { username, password, inviteCode }));
    },
    setupAdmin: async (username, password) => {
        await serverFetch("/api/auth/setup", serverJsonInit("POST", { username, password }));
    },
    logout: async () => {
        try {
            await serverFetch("/api/auth/logout", serverJsonInit("POST", {}));
        } finally {
            set({ user: null });
        }
    },
    checkAuth: async () => {
        try {
            const data = await serverFetch<{ user: SessionUser | null }>("/api/auth/me");
            set({ user: data.user, authChecked: true });
            if (data.user) syncStoresFromServer();
            return data.user;
        } catch {
            set({ user: null, authChecked: true });
            return null;
        }
    },
    fetchServerStatus: async () => {
        const data = await serverFetch<{ needsSetup: boolean; registrationOpen: boolean }>("/api/auth/status");
        set({ serverStatus: data });
        return data;
    },
    clearSession: () => set({ user: null }),
}));
