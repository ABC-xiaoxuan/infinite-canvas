import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";

import { nanoid } from "nanoid";
import i18n from "@/i18n";
import { localForageStorage } from "@/lib/localforage-storage";
import { deleteServerProject, scheduleProjectPush } from "@/services/server-sync";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { CanvasAssistantSession, CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
};

export type CanvasDeletedProject = {
    id: string;
    deletedAt: string;
};

type CanvasStore = {
    hydrated: boolean;
    projects: CanvasProject[];
    deletedProjects: CanvasDeletedProject[];
    createProject: (title?: string) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => void;
    deleteProjects: (ids: string[]) => void;
    replaceProjects: (projects: CanvasProject[], deletedProjects?: CanvasDeletedProject[]) => void;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "backgroundMode" | "showImageInfo" | "viewport">>) => void;
    /** Pull server projects once after login and merge with local state (newer updatedAt wins per project). */
    syncFromServer: () => Promise<void>;
    /** Clear local projects and persisted storage (used on logout or switching accounts). */
    resetLocalState: () => Promise<void>;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "infinite-canvas:canvas_store";

/** Fire-and-forget server upload for one project; snapshot is read at flush time. */
function pushProject(get: () => CanvasStore, id: string) {
    scheduleProjectPush(id, () => {
        const project = get().projects.find((item) => item.id === id);
        if (!project) return null;
        const { title, nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport, createdAt, updatedAt } = project;
        return { title, data: { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo, viewport, createdAt, updatedAt } };
    });
}
type PersistedCanvasState = Pick<CanvasStore, "projects" | "deletedProjects">;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let queuedPersistState: PersistedCanvasState | null = null;

const canvasStorage: PersistStorage<CanvasStore> = {
    getItem: async (name) => {
        const value = await localForageStorage.getItem(name);
        if (!value) return null;
        const parsed = JSON.parse(value) as StorageValue<CanvasStore>;
        queuedPersistState = parsed.state as PersistedCanvasState;
        return parsed;
    },
    setItem: (name, value) => {
        const nextState = value.state as PersistedCanvasState;
        if (queuedPersistState && queuedPersistState.projects === nextState.projects && queuedPersistState.deletedProjects === nextState.deletedProjects) return;
        queuedPersistState = nextState;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            void localForageStorage.setItem(name, JSON.stringify(value));
        }, 400);
    },
    removeItem: (name) => localForageStorage.removeItem(name),
};

export const useCanvasStore = create<CanvasStore>()(
    persist(
        (set, get) => ({
            hydrated: false,
            projects: [],
            deletedProjects: [],
            createProject: (title = i18n.t("canvas.project.untitled")) => {
                const now = new Date().toISOString();
                const id = nanoid();
                const project: CanvasProject = {
                    id,
                    title,
                    createdAt: now,
                    updatedAt: now,
                    nodes: [],
                    connections: [],
                    chatSessions: [],
                    activeChatId: null,
                    backgroundMode: "lines",
                    showImageInfo: false,
                    viewport: initialViewport,
                };
                set((state) => ({ projects: [project, ...state.projects] }));
                pushProject(get, id);
                return id;
            },
            importProject: (source) => {
                const now = new Date().toISOString();
                const project: CanvasProject = {
                    id: nanoid(),
                    title: source.title || i18n.t("canvas.project.imported"),
                    createdAt: source.createdAt || now,
                    updatedAt: now,
                    nodes: source.nodes || [],
                    connections: source.connections || [],
                    chatSessions: source.chatSessions || [],
                    activeChatId: source.activeChatId || null,
                    backgroundMode: source.backgroundMode || "lines",
                    showImageInfo: source.showImageInfo || false,
                    viewport: source.viewport || initialViewport,
                };
                set((state) => ({ projects: [project, ...state.projects] }));
                pushProject(get, project.id);
                return project.id;
            },
            openProject: (id) => {
                return get().projects.find((item) => item.id === id) || null;
            },
            renameProject: (id, title) =>
                set((state) => {
                    const next = {
                        projects: state.projects.map((project) => (project.id === id ? { ...project, title: title.trim() || project.title, updatedAt: new Date().toISOString() } : project)),
                    };
                    pushProject(get, id);
                    return next;
                }),
            deleteProjects: (ids) => {
                set((state) => {
                    const now = new Date().toISOString();
                    const removing = new Set(ids);
                    const projects = state.projects.filter((project) => !removing.has(project.id));
                    const deletedProjects = [...state.deletedProjects.filter((item) => !removing.has(item.id)), ...ids.map((id) => ({ id, deletedAt: now }))];
                    return { projects, deletedProjects };
                });
                for (const id of ids) {
                    void deleteServerProject(id);
                }
            },
            replaceProjects: (projects, deletedProjects = []) => set({ projects, deletedProjects }),
            updateProject: (id, patch) =>
                set((state) => {
                    const next = {
                        projects: state.projects.map((project) => (project.id === id ? { ...project, ...patch, updatedAt: new Date().toISOString() } : project)),
                    };
                    pushProject(get, id);
                    return next;
                }),
            syncFromServer: async () => {
                try {
                    const { fetchServerProjects } = await import("@/services/server-sync");
                    const serverProjects = await fetchServerProjects();
                    const state = get();
                    const live = new Map<string, CanvasProject>();
                    for (const item of serverProjects) {
                        if (item.deletedAt) continue;
                        const data = item.data as Partial<CanvasProject>;
                        live.set(item.id, {
                            id: item.id,
                            title: item.title || data.title || i18n.t("canvas.project.untitled"),
                            createdAt: data.createdAt || item.updatedAt,
                            updatedAt: item.updatedAt,
                            nodes: data.nodes || [],
                            connections: data.connections || [],
                            chatSessions: data.chatSessions || [],
                            activeChatId: data.activeChatId ?? null,
                            backgroundMode: data.backgroundMode || "lines",
                            showImageInfo: data.showImageInfo || false,
                            viewport: data.viewport || initialViewport,
                        });
                    }
                    const deletedAt = (id: string) => serverProjects.find((item) => item.id === id)?.deletedAt;
                    const mergedProjects = [...state.projects.map((project) => {
                        const remote = live.get(project.id);
                        if (!remote) {
                            // Local-only project that was deleted on the server: drop it.
                            return deletedAt(project.id) ? null : project;
                        }
                        return remote.updatedAt > project.updatedAt ? remote : project;
                    }).filter((project): project is CanvasProject => Boolean(project)), ...[...live.values()].filter((remote) => !state.projects.some((project) => project.id === remote.id))];
                    const mergedDeleted = [...state.deletedProjects.filter((item) => !deletedAt(item.id)), ...serverProjects.filter((item) => item.deletedAt && !state.deletedProjects.some((local) => local.id === item.id)).map((item) => ({ id: item.id, deletedAt: item.deletedAt as string }))];
                    set({ projects: mergedProjects, deletedProjects: mergedDeleted });
                    // Push back any local-only projects and local-only deletions so both sides converge.
                    for (const project of mergedProjects) {
                        if (!serverProjects.some((item) => item.id === project.id)) pushProject(get, project.id);
                    }
                    for (const item of state.deletedProjects) {
                        if (mergedDeleted.includes(item) && !serverProjects.some((remote) => remote.id === item.id)) void deleteServerProject(item.id);
                    }
                } catch {
                    // Server unreachable: keep the local canvas state.
                }
            },
            resetLocalState: async () => {
                if (saveTimer) {
                    clearTimeout(saveTimer);
                    saveTimer = null;
                }
                queuedPersistState = { projects: [], deletedProjects: [] };
                set({ projects: [], deletedProjects: [] });
                try {
                    await localForageStorage.removeItem(CANVAS_STORE_KEY);
                } catch {
                    // Ignore storage errors.
                }
            },
        }),
        {
            name: CANVAS_STORE_KEY,
            storage: canvasStorage,
            partialize: (state) =>
                ({
                    projects: state.projects,
                    deletedProjects: state.deletedProjects,
                }) as StorageValue<CanvasStore>["state"],
            onRehydrateStorage: () => () => {
                useCanvasStore.setState({ hydrated: true });
            },
        },
    ),
);
