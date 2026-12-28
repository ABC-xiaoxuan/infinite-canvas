import { create } from "zustand";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";
import { syncConfigFromServer, useConfigStore } from "@/stores/use-config-store";

const LAST_USER_ID_KEY = "infinite-canvas:last_user_id";

function getLastUserId(): string {
    try {
        return window.localStorage.getItem(LAST_USER_ID_KEY) || "";
    } catch {
        return "";
    }
}

function setLastUserId(userId: string | null) {
    try {
        if (userId) window.localStorage.setItem(LAST_USER_ID_KEY, userId);
        else window.localStorage.removeItem(LAST_USER_ID_KEY);
    } catch {
        // Ignore storage errors.
    }
}

/** Clear all account-scoped local state & caches so switching accounts or logging out never leaks or cross-uploads data. */
async function clearLocalAccountData() {
    useConfigStore.getState().resetLocalConfig();
    const [{ useCanvasStore }, { useAssetStore }, { clearServerSyncCaches }, { default: localforage }] = await Promise.all([
        import("@/stores/canvas/use-canvas-store"),
        import("@/stores/use-asset-store"),
        import("@/services/server-sync"),
        import("localforage"),
    ]);
    await clearServerSyncCaches();
    await Promise.all([
        useCanvasStore.getState().resetLocalState(),
        useAssetStore.getState().resetLocalState(),
        localforage.createInstance({ name: "infinite-canvas", storeName: "image_generation_logs" }).clear().catch(() => undefined),
        localforage.createInstance({ name: "infinite-canvas", storeName: "video_generation_logs" }).clear().catch(() => undefined),
        localforage.createInstance({ name: "infinite-canvas", storeName: "ecom_suite_workspace" }).clear().catch(() => undefined),
        localforage.createInstance({ name: "infinite-canvas", storeName: "wedding_studio_workspace" }).clear().catch(() => undefined),
    ]);
}

/** Sync server state after login; if switching to a different account, wipe previous local caches first to avoid cross-account leakage. */
async function hydrateSignedInAccount(user: SessionUser) {
    const prevUserId = getLastUserId();
    const switchedAccount = Boolean(prevUserId && prevUserId !== user.id);
    if (switchedAccount) {
        await clearLocalAccountData();
    }
    setLastUserId(user.id);

    await syncConfigFromServer();
    const [{ useCanvasStore }, { useAssetStore }, { migrateLocalDataToServer }] = await Promise.all([
        import("@/stores/canvas/use-canvas-store"),
        import("@/stores/use-asset-store"),
        import("@/services/server-sync"),
    ]);
    await Promise.all([useCanvasStore.getState().syncFromServer(), useAssetStore.getState().syncFromServer()]);
    // Only offer first-time local migration when staying on the same browser session without an account switch.
    if (!switchedAccount) {
        void migrateLocalDataToServer();
    }
}

export type SessionUser = {
    id: string;
    username: string;
    role: string;
};

export type UserQuotaStatus = {
    dayKey: string;
    used: number;
    limit: number;
    remaining: number | null;
    unlimited: boolean;
    source: "admin" | "user" | "global" | "none";
    userLimit: number | null;
    globalLimit: number;
};

export type ServerAnnouncement = {
    enabled: boolean;
    text: string;
    tone: "info" | "warning";
};

export type ServerStatus = {
    needsSetup: boolean;
    registrationOpen: boolean;
    registrationMode?: "closed" | "invite" | "open";
    requireApproval?: boolean;
    welcomeNotice?: string;
    announcement?: ServerAnnouncement | null;
};

type UserStore = {
    user: SessionUser | null;
    quota: UserQuotaStatus | null;
    /** null = not yet checked, true/false = auth status known */
    authChecked: boolean;
    /** server /api/auth/status payload */
    serverStatus: ServerStatus | null;
    login: (username: string, password: string) => Promise<SessionUser>;
    register: (username: string, password: string, inviteCode?: string) => Promise<{ status: "approved" | "pending" }>;
    setupAdmin: (username: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    checkAuth: () => Promise<SessionUser | null>;
    refreshQuota: () => Promise<UserQuotaStatus | null>;
    fetchServerStatus: () => Promise<ServerStatus>;
    clearSession: () => void;
};

export const useUserStore = create<UserStore>()((set) => ({
    user: null,
    quota: null,
    authChecked: false,
    serverStatus: null,
    login: async (username, password) => {
        const data = await serverFetch<{ user: SessionUser }>("/api/auth/login", serverJsonInit("POST", { username, password }));
        set({ user: data.user, authChecked: true });
        await hydrateSignedInAccount(data.user);
        void serverFetch<{ quota: UserQuotaStatus }>("/api/auth/quota")
            .then((res) => set({ quota: res.quota }))
            .catch(() => undefined);
        return data.user;
    },
    register: async (username, password, inviteCode = "") => {
        const res = await serverFetch<{ status?: "approved" | "pending" }>(
            "/api/auth/register",
            serverJsonInit("POST", { username, password, inviteCode }),
        );
        return { status: res?.status === "pending" ? "pending" : "approved" };
    },
    setupAdmin: async (username, password) => {
        await serverFetch("/api/auth/setup", serverJsonInit("POST", { username, password }));
    },
    logout: async () => {
        try {
            await serverFetch("/api/auth/logout", serverJsonInit("POST", {}));
        } finally {
            set({ user: null, quota: null });
            setLastUserId(null);
            await clearLocalAccountData();
        }
    },
    checkAuth: async () => {
        try {
            const data = await serverFetch<{ user: SessionUser | null; quota?: UserQuotaStatus | null }>("/api/auth/me");
            set({ user: data.user, quota: data.quota ?? null, authChecked: true });
            if (data.user) {
                void hydrateSignedInAccount(data.user);
            } else if (getLastUserId()) {
                // Session expired or cleared server-side: wipe stale account caches from the browser.
                setLastUserId(null);
                void clearLocalAccountData();
            }
            return data.user;
        } catch {
            set({ user: null, quota: null, authChecked: true });
            return null;
        }
    },
    refreshQuota: async () => {
        try {
            const data = await serverFetch<{ quota: UserQuotaStatus }>("/api/auth/quota");
            set({ quota: data.quota });
            return data.quota;
        } catch {
            return null;
        }
    },
    fetchServerStatus: async () => {
        const data = await serverFetch<ServerStatus>("/api/auth/status");
        set({ serverStatus: data });
        return data;
    },
    clearSession: () => {
        set({ user: null, quota: null });
        if (getLastUserId()) {
            setLastUserId(null);
            void clearLocalAccountData();
        }
    },
}));
