import { useEffect, useSyncExternalStore } from "react";
import { Check, Download, Maximize2, Pencil, Trash2, X } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Input } from "antd";
import { useTranslation } from "react-i18next";

import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { useCanvasUiStore } from "@/stores/canvas/use-canvas-ui-store";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { ensureImagePreview, getImagePreviewRevision, previewUrlFor, subscribeImagePreviews } from "@/services/image-storage";
import { CanvasNodeType } from "@/types/canvas";

function resolveProjectCover(project: CanvasProject): { url: string; storageKey?: string } {
    for (let i = project.nodes.length - 1; i >= 0; i -= 1) {
        const node = project.nodes[i];
        if (node.type !== CanvasNodeType.Image) continue;
        const storageKey = typeof node.metadata?.storageKey === "string" ? node.metadata.storageKey : "";
        if (storageKey) {
            return { url: previewUrlFor(storageKey) || "", storageKey };
        }
        const content = typeof node.metadata?.content === "string" ? node.metadata.content : "";
        if (content && !content.startsWith("blob:")) return { url: content };
    }
    return { url: "" };
}

export function CanvasProjectCard({ project }: { project: CanvasProject }) {
    const { i18n, t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);

    const renameProject = useCanvasStore((state) => state.renameProject);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const editingId = useCanvasUiStore((state) => state.editingProjectId);
    const editingTitle = useCanvasUiStore((state) => state.editingProjectTitle);
    const startEditing = useCanvasUiStore((state) => state.startEditingProject);
    const setEditingTitle = useCanvasUiStore((state) => state.setEditingProjectTitle);
    const stopEditing = useCanvasUiStore((state) => state.stopEditingProject);
    const toggleSelected = useCanvasUiStore((state) => state.toggleSelectedProjectId);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);
    const editing = editingId === project.id;
    const selected = selectedIds.includes(project.id);
    const cover = resolveProjectCover(project);

    useEffect(() => {
        if (cover.storageKey && !cover.url) {
            void ensureImagePreview(cover.storageKey);
        }
    }, [cover.storageKey, cover.url]);

    const open = () => {
        navigate(`/canvas/${project.id}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`);
    };
    const saveTitle = () => {
        renameProject(project.id, editingTitle);
        stopEditing();
    };

    return (
        <article
            className="apple-card group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xs hover:border-foreground/30"
            onClick={() => !editing && open()}
        >
            {/* 画布视觉封面区 */}
            <div className="relative aspect-[16/10] w-full overflow-hidden bg-secondary/70">
                {cover.url ? (
                    <img
                        src={cover.url}
                        alt={project.title}
                        className="size-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    />
                ) : (
                    <div
                        className="flex size-full items-center justify-center text-muted-foreground/45"
                        style={{
                            backgroundImage: "radial-gradient(circle, currentColor 1px, transparent 1px)",
                            backgroundSize: "16px 16px",
                        }}
                    >
                        <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-card/90 text-muted-foreground">
                            <Maximize2 className="size-4" />
                        </div>
                    </div>
                )}
                <div
                    className="absolute left-3 top-3"
                    onClick={(event) => event.stopPropagation()}
                >
                    <input
                        type="checkbox"
                        checked={selected}
                        onChange={(event) => toggleSelected(project.id, event.target.checked)}
                        className="size-4 cursor-pointer rounded accent-foreground"
                        aria-label={t("canvas.project.select", { name: project.title })}
                    />
                </div>
            </div>

            {/* 信息与操作栏 */}
            <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                    {editing ? (
                        <Input
                            className="min-w-0"
                            size="small"
                            value={editingTitle}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => setEditingTitle(event.target.value)}
                            onKeyDown={(event) => event.key === "Enter" && saveTitle()}
                            autoFocus
                        />
                    ) : (
                        <h2 className="truncate text-[15px] font-semibold tracking-tight text-foreground">{project.title}</h2>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                        {t("canvas.project.stats", { nodes: project.nodes.length, connections: project.connections.length })}
                    </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                    <p className="text-[11px] text-muted-foreground">
                        {t("canvas.project.updated", {
                            date: new Date(project.updatedAt).toLocaleString(i18n.resolvedLanguage, {
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                            }),
                        })}
                    </p>
                    <div className="flex items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
                        {editing ? (
                            <>
                                <Button type="text" size="small" shape="circle" icon={<Check className="size-3.5" />} onClick={saveTitle} aria-label={t("canvas.project.saveName")} />
                                <Button type="text" size="small" shape="circle" icon={<X className="size-3.5" />} onClick={stopEditing} aria-label={t("canvas.project.cancelRename")} />
                            </>
                        ) : (
                            <>
                                <Button type="text" size="small" shape="circle" icon={<Download className="size-3.5" />} onClick={() => void exportCanvasProjects([project], project.title || t("canvas.title"))} aria-label={t("canvas.project.export")} />
                                <Button type="text" size="small" shape="circle" icon={<Pencil className="size-3.5" />} onClick={() => startEditing(project.id, project.title)} aria-label={t("canvas.project.rename")} />
                                <Button type="text" size="small" shape="circle" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleteIds([project.id])} aria-label={t("canvas.project.delete")} />
                            </>
                        )}
                    </div>
                </div>
            </div>
        </article>
    );
}
