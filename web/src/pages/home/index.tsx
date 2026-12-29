import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { ArrowRight, ArrowUpRight, Clock, Heart, ImagePlus, Layers, Maximize2, Plus, ShoppingBag, Sparkles, Upload, Video, X } from "lucide-react";
import { App, Image, Select } from "antd";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { createCanvasNode, imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { cn } from "@/lib/utils";
import { loadHistorySnapshots, type EcomHistoryItem } from "@/pages/ecom/storage";
import { loadWeddingHistory, type WeddingHistoryItem } from "@/pages/wedding/storage";
import { formatRelativeTime } from "@/pages/ecom/utils";
import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { listEcomSuites, type SuiteIndexItem } from "@/services/api/ecom";
import { ensureImagePreview, getImagePreviewRevision, previewUrlFor, subscribeImagePreviews, uploadImage } from "@/services/image-storage";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import i18n from "@/i18n";

type ComposerMode = "canvas" | "ecom" | "wedding" | "image" | "video";

const COMPOSER_MODES: Array<{ key: ComposerMode; label: string; placeholder: string; icon: typeof Maximize2 }> = [
    {
        key: "canvas",
        label: "无限画布",
        placeholder: "描述你想创作的画面、品牌视觉，按 Enter 直接进入无限画布（Shift + Enter 换行）...",
        icon: Maximize2,
    },
    {
        key: "ecom",
        label: "商品套图",
        placeholder: "描述商品卖点、风格或平台需求（如：轻奢珠宝主图，黑金高级暗调质感），按 Enter 进入...",
        icon: ShoppingBag,
    },
    {
        key: "wedding",
        label: "AI 婚纱照",
        placeholder: "描述想要的婚纱氛围、季节或定制要求，拖入人物照片后按 Enter 进入婚纱工作台...",
        icon: Heart,
    },
    {
        key: "image",
        label: "快速生图",
        placeholder: "输入生图提示词，按 Enter 直接进入生图工作台开始出图...",
        icon: ImagePlus,
    },
    {
        key: "video",
        label: "AI 视频",
        placeholder: "描述镜头运镜、主体动作与光影氛围，按 Enter 进入视频工作台创作...",
        icon: Video,
    },
];

const RATIO_OPTIONS = [
    { value: "1:1", label: "1:1" },
    { value: "3:4", label: "3:4" },
    { value: "4:3", label: "4:3" },
    { value: "16:9", label: "16:9" },
    { value: "9:16", label: "9:16" },
];

function extractProjectCover(project: CanvasProject): { url: string; storageKey?: string } {
    for (let i = project.nodes.length - 1; i >= 0; i -= 1) {
        const node = project.nodes[i];
        if (node.type !== CanvasNodeType.Image) continue;
        const storageKey = typeof node.metadata?.storageKey === "string" ? node.metadata.storageKey : "";
        if (storageKey) {
            const preview = previewUrlFor(storageKey);
            if (preview) return { url: preview, storageKey };
            return { url: "", storageKey };
        }
        const content = typeof node.metadata?.content === "string" ? node.metadata.content : "";
        if (content && !content.startsWith("blob:")) return { url: content };
    }
    return { url: "" };
}

type RecentWorkItem = {
    id: string;
    kind: "canvas" | "ecom" | "wedding";
    title: string;
    subtitle: string;
    coverUrl: string;
    updatedAt: number;
    onOpen: () => void;
};

export default function IndexPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);

    const user = useUserStore((state) => state.user);
    const projects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const updateConfig = useConfigStore((state) => state.updateConfig);

    const [mode, setMode] = useState<ComposerMode>("canvas");
    const [prompt, setPrompt] = useState("");
    const [ratio, setRatio] = useState("3:4");
    const [composerImages, setComposerImages] = useState<Array<{ id: string; file: File; previewUrl: string }>>([]);
    const [composerDragActive, setComposerDragActive] = useState(false);
    const [launching, setLaunching] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const composerImagesRef = useRef(composerImages);
    composerImagesRef.current = composerImages;

    useEffect(() => {
        return () => {
            composerImagesRef.current.forEach((item) => URL.revokeObjectURL(item.previewUrl));
        };
    }, []);

    const appendComposerFiles = (files: FileList | File[] | null) => {
        const valid = Array.from(files || []).filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name));
        if (!valid.length) return;
        setComposerImages((prev) => {
            const room = Math.max(0, 4 - prev.length);
            if (!room) {
                message.warning("首页快捷参考图最多添加 4 张，进入工作台后可继续添加更多");
                return prev;
            }
            const next = valid.slice(0, room).map((file) => ({
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                file,
                previewUrl: URL.createObjectURL(file),
            }));
            return [...prev, ...next];
        });
    };

    const removeComposerImage = (id: string) => {
        setComposerImages((prev) => {
            const target = prev.find((item) => item.id === id);
            if (target) URL.revokeObjectURL(target.previewUrl);
            return prev.filter((item) => item.id !== id);
        });
    };

    const handleComposerDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setComposerDragActive(false);
        if (e.dataTransfer.files?.length) appendComposerFiles(e.dataTransfer.files);
    };

    const [promptShowcase, setPromptShowcase] = useState<Prompt[]>([]);
    const [activeTag, setActiveTag] = useState<string>("全部");
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);

    const [ecomHistory, setEcomHistory] = useState<EcomHistoryItem[]>([]);
    const [ecomCovers, setEcomCovers] = useState<Record<string, string>>({});
    const [weddingHistory, setWeddingHistory] = useState<WeddingHistoryItem[]>([]);
    const [weddingCovers, setWeddingCovers] = useState<Record<string, string>>({});
    const [featuredSuites, setFeaturedSuites] = useState<SuiteIndexItem[]>([]);
    const [suitesTotal, setSuitesTotal] = useState<number>(1173);

    useEffect(() => {
        void fetchPrompts({ pageSize: 24 })
            .then((data) => setPromptShowcase(data.items))
            .catch((error) => message.error(error instanceof Error ? error.message : i18n.t("home.promptError")));
    }, [message]);

    useEffect(() => {
        let cancelled = false;
        void listEcomSuites({ sort: "featured", limit: 4 })
            .then((res) => {
                if (cancelled) return;
                setFeaturedSuites(res.items);
                if (res.total > 0) setSuitesTotal(res.total);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        void Promise.all([
            loadHistorySnapshots().catch(() => [] as EcomHistoryItem[]),
            loadWeddingHistory().catch(() => [] as WeddingHistoryItem[]),
        ]).then(([ecomItems, weddingItems]) => {
            if (cancelled) return;
            setEcomHistory(ecomItems.slice(0, 4));
            setWeddingHistory(weddingItems.slice(0, 4));
        });
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const urls: Record<string, string> = {};
        ecomHistory.forEach((item) => {
            if (item.coverBlob) urls[item.id] = URL.createObjectURL(item.coverBlob);
        });
        setEcomCovers(urls);
        return () => {
            Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
        };
    }, [ecomHistory]);

    useEffect(() => {
        const urls: Record<string, string> = {};
        weddingHistory.forEach((item) => {
            if (item.coverBlob) urls[item.id] = URL.createObjectURL(item.coverBlob);
        });
        setWeddingCovers(urls);
        return () => {
            Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
        };
    }, [weddingHistory]);

    const sortedProjects = useMemo(
        () => [...projects].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 4),
        [projects],
    );

    // Hydrate IndexedDB thumbnail previews for recent canvas projects
    useEffect(() => {
        sortedProjects.forEach((project) => {
            const { storageKey } = extractProjectCover(project);
            if (storageKey) void ensureImagePreview(storageKey);
        });
    }, [sortedProjects]);

    const recentWorks = useMemo<RecentWorkItem[]>(() => {
        const canvasItems: RecentWorkItem[] = sortedProjects.map((project) => {
            const cover = extractProjectCover(project);
            return {
                id: `canvas-${project.id}`,
                kind: "canvas",
                title: project.title || "未命名画布",
                subtitle: `${project.nodes.length} 个节点`,
                coverUrl: cover.url,
                updatedAt: new Date(project.updatedAt).getTime() || 0,
                onOpen: () => navigate(`/canvas/${project.id}`),
            };
        });
        const ecomItems: RecentWorkItem[] = ecomHistory.map((item) => ({
            id: `ecom-${item.id}`,
            kind: "ecom",
            title: item.title || "商品套图任务",
            subtitle: `商品套图 · ${item.successShots}/${item.totalShots} 张`,
            coverUrl: ecomCovers[item.id] || "",
            updatedAt: item.updatedAt || 0,
            onOpen: () => navigate("/ecom"),
        }));
        const weddingItems: RecentWorkItem[] = weddingHistory.map((item) => ({
            id: `wedding-${item.id}`,
            kind: "wedding",
            title: item.title || "AI 婚纱照",
            subtitle: `AI 婚纱照 · ${item.successFrames}/${item.totalFrames} 张`,
            coverUrl: weddingCovers[item.id] || "",
            updatedAt: item.updatedAt || 0,
            onOpen: () => navigate("/wedding", { state: { openHistoryId: item.id } }),
        }));
        return [...canvasItems, ...ecomItems, ...weddingItems].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4);
    }, [sortedProjects, ecomHistory, ecomCovers, weddingHistory, weddingCovers, navigate]);

    const availableTags = useMemo(() => {
        const counter = new Map<string, number>();
        promptShowcase.forEach((item) => {
            item.tags.forEach((tag) => {
                const clean = tag.trim();
                if (!clean) return;
                counter.set(clean, (counter.get(clean) || 0) + 1);
            });
        });
        const topTags = [...counter.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([tag]) => tag);
        return ["全部", ...topTags];
    }, [promptShowcase]);

    const filteredShowcase = useMemo(() => {
        if (activeTag === "全部") return promptShowcase;
        return promptShowcase.filter((item) => item.tags.includes(activeTag));
    }, [promptShowcase, activeTag]);

    const openNewCanvasWithPrompt = async (seedPrompt: string, seedRatio?: string, seedFiles: File[] = []) => {
        const clean = seedPrompt.trim();
        const title = clean ? clean.slice(0, 16) : seedFiles.length ? seedFiles[0].name.replace(/\.[^.]+$/, "").slice(0, 16) : t("canvas.defaultTitle", { count: projects.length + 1 });
        const id = createProject(title);
        const nodes: CanvasNodeData[] = [];
        const connections: CanvasConnection[] = [];

        if (seedFiles.length) {
            for (let idx = 0; idx < seedFiles.length; idx += 1) {
                const uploaded = await uploadImage(seedFiles[idx]);
                const fitted = fitNodeSize(uploaded.width, uploaded.height, 300, 300);
                const imgNode: CanvasNodeData = {
                    ...createCanvasNode(
                        CanvasNodeType.Image,
                        { x: 220 + (idx % 2) * 340, y: 220 + Math.floor(idx / 2) * 340 },
                        imageMetadata(uploaded),
                    ),
                    ...fitted,
                };
                nodes.push(imgNode);
            }
        }

        if (clean) {
            const targetX = seedFiles.length ? 920 : 460;
            const genNode = createCanvasNode(
                CanvasNodeType.Image,
                { x: targetX, y: 280 },
                {
                    prompt: clean,
                    size: seedRatio || ratio,
                    ...(seedFiles.length ? { generationType: "edit" } : {}),
                },
            );
            nodes.push(genNode);
            if (seedFiles.length) {
                for (let idx = 0; idx < nodes.length - 1; idx += 1) {
                    connections.push({
                        id: `conn-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                        fromNodeId: nodes[idx].id,
                        toNodeId: genNode.id,
                    });
                }
            }
        }

        if (nodes.length) {
            updateProject(id, { nodes, connections });
        }
        navigate(`/canvas/${id}`);
    };

    const handleStartCreate = async () => {
        if (launching) return;
        const clean = prompt.trim();
        const files = composerImages.map((item) => item.file);
        if (ratio) updateConfig("size", ratio);

        if (mode === "canvas") {
            setLaunching(true);
            try {
                await openNewCanvasWithPrompt(clean, ratio, files);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "创建画布失败，请重试");
            } finally {
                setLaunching(false);
            }
            return;
        }
        if (mode === "ecom") {
            navigate("/ecom", { state: { prefillRequirement: clean, prefillSize: ratio, prefillFiles: files } });
            return;
        }
        if (mode === "wedding") {
            navigate("/wedding", { state: { prefillNotes: clean, prefillSize: ratio, prefillFiles: files } });
            return;
        }
        if (mode === "image") {
            navigate("/image", { state: { prefillPrompt: clean, prefillSize: ratio, prefillFiles: files } });
            return;
        }
        navigate("/video", { state: { prefillPrompt: clean, prefillFiles: files } });
    };

    const activeModeMeta = COMPOSER_MODES.find((m) => m.key === mode) || COMPOSER_MODES[0];

    return (
        <main className="thin-scrollbar relative h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto flex w-full max-w-[1320px] flex-col gap-12 px-5 py-10 sm:px-8 lg:px-12 lg:py-14">
                {/* 居中工作室创作台（对标 Lovart 暗黑 × Krea 极净亮色） */}
                <section className="mx-auto flex w-full max-w-[780px] flex-col items-center pt-2 text-center sm:pt-4">
                    <h1 className="text-[28px] font-semibold tracking-tight text-foreground sm:text-[36px]">
                        {user ? `${user.username}，开始今天的视觉创作` : "开始你的视觉创作"}
                    </h1>

                    <div
                        onDragOver={(e) => {
                            e.preventDefault();
                            if (!composerDragActive) setComposerDragActive(true);
                        }}
                        onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setComposerDragActive(false);
                        }}
                        onDrop={handleComposerDrop}
                        className={cn(
                            "mt-6 w-full rounded-3xl border bg-card p-3.5 text-left shadow-[0_12px_40px_-16px_rgba(0,0,0,0.12)] transition-colors focus-within:border-foreground/30 dark:shadow-[0_18px_48px_-18px_rgba(0,0,0,0.65)] sm:p-4",
                            composerDragActive ? "border-foreground bg-secondary/40" : "border-border",
                        )}
                    >
                        {composerImages.length > 0 ? (
                            <div className="mb-2.5 flex flex-wrap items-center gap-2 px-1">
                                {composerImages.map((img) => (
                                    <div key={img.id} className="group/thumb relative size-14 overflow-hidden rounded-xl border border-border bg-secondary">
                                        <img src={img.previewUrl} alt={img.file.name} className="size-full object-cover" />
                                        <button
                                            type="button"
                                            onClick={() => removeComposerImage(img.id)}
                                            aria-label="移除参考图"
                                            className="absolute right-1 top-1 inline-flex size-4 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition group-hover/thumb:opacity-100"
                                        >
                                            <X className="size-2.5" />
                                        </button>
                                    </div>
                                ))}
                                {composerImages.length < 4 ? (
                                    <button
                                        type="button"
                                        onClick={() => fileInputRef.current?.click()}
                                        className="inline-flex size-14 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-border text-muted-foreground transition hover:border-foreground/40 hover:text-foreground"
                                        title="继续添加参考图"
                                    >
                                        <Plus className="size-4" />
                                    </button>
                                ) : null}
                            </div>
                        ) : null}

                        <textarea
                            rows={3}
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                    e.preventDefault();
                                    void handleStartCreate();
                                }
                            }}
                            placeholder={composerDragActive ? "松开鼠标即可添加参考图..." : activeModeMeta.placeholder}
                            className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
                        />

                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                                if (e.target.files?.length) appendComposerFiles(e.target.files);
                                e.target.value = "";
                            }}
                        />

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 border-t border-border/70 pt-3">
                            <div className="flex flex-wrap items-center gap-1">
                                {COMPOSER_MODES.map((item) => {
                                    const Icon = item.icon;
                                    const active = item.key === mode;
                                    return (
                                        <button
                                            key={item.key}
                                            type="button"
                                            onClick={() => setMode(item.key)}
                                            className={cn(
                                                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition",
                                                active
                                                    ? "bg-foreground text-background"
                                                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                                            )}
                                        >
                                            <Icon className="size-3.5" />
                                            <span>{item.label}</span>
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => fileInputRef.current?.click()}
                                    title="上传或拖入参考图（最多 4 张）"
                                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-xs text-muted-foreground transition hover:border-foreground/30 hover:text-foreground"
                                >
                                    <Upload className="size-3.5" />
                                    <span className="hidden sm:inline">{composerImages.length ? `已选 ${composerImages.length} 张` : "参考图"}</span>
                                </button>
                                <Select
                                    size="small"
                                    value={ratio}
                                    onChange={setRatio}
                                    options={RATIO_OPTIONS}
                                    style={{ width: 76 }}
                                    variant="filled"
                                />
                                <button
                                    type="button"
                                    disabled={launching}
                                    onClick={() => void handleStartCreate()}
                                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition hover:opacity-88 active:scale-[0.98] disabled:opacity-60"
                                >
                                    <span>{launching ? "正在进入..." : "开始创作"}</span>
                                    <ArrowRight className="size-3.5" />
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* 极简快捷辅助入口 */}
                    <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                        <button
                            type="button"
                            onClick={() => void openNewCanvasWithPrompt("")}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/60 px-3 py-1 transition hover:border-foreground/30 hover:text-foreground"
                        >
                            <Plus className="size-3" />
                            <span>新建空白画布</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => navigate("/batch")}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/60 px-3 py-1 transition hover:border-foreground/30 hover:text-foreground"
                        >
                            <Layers className="size-3" />
                            <span>多图批量出图</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => navigate("/suites")}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/60 px-3 py-1 transition hover:border-foreground/30 hover:text-foreground"
                        >
                            <ShoppingBag className="size-3" />
                            <span>{suitesTotal.toLocaleString()} 套电商套图广场</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => navigate("/wedding")}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/60 px-3 py-1 transition hover:border-foreground/30 hover:text-foreground"
                        >
                            <Heart className="size-3" />
                            <span>AI 婚纱照 · 9 大风格</span>
                        </button>
                    </div>
                </section>

                {/* 最近项目（带真实封面预览卡片） */}
                {recentWorks.length > 0 ? (
                    <section className="space-y-4">
                        <div className="flex items-center justify-between">
                            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">最近项目</h2>
                            <button
                                type="button"
                                onClick={() => navigate("/canvas")}
                                className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
                            >
                                <span>查看全部</span>
                                <ArrowRight className="size-3.5" />
                            </button>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            {recentWorks.map((item) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={item.onOpen}
                                    className="apple-card group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card text-left hover:border-foreground/25"
                                >
                                    <div className="relative aspect-[16/10] w-full overflow-hidden bg-secondary/70">
                                        {item.coverUrl ? (
                                            <img
                                                src={item.coverUrl}
                                                alt={item.title}
                                                className="size-full object-cover transition duration-500 group-hover:scale-[1.03]"
                                            />
                                        ) : (
                                            <div
                                                className="flex size-full items-center justify-center text-muted-foreground/50"
                                                style={{
                                                    backgroundImage:
                                                        "radial-gradient(circle, currentColor 1px, transparent 1px)",
                                                    backgroundSize: "16px 16px",
                                                }}
                                            >
                                                <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-card/90 text-muted-foreground shadow-xs">
                                                    {item.kind === "ecom" ? <ShoppingBag className="size-4" /> : item.kind === "wedding" ? <Heart className="size-4" /> : <Maximize2 className="size-4" />}
                                                </div>
                                            </div>
                                        )}
                                        <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                                            {item.kind === "ecom" ? "商品套图" : item.kind === "wedding" ? "AI 婚纱照" : "无限画布"}
                                        </span>
                                    </div>
                                    <div className="flex flex-col gap-1 px-3.5 py-3">
                                        <div className="truncate text-sm font-medium text-foreground">{item.title}</div>
                                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                            <span className="truncate">{item.subtitle}</span>
                                            <span className="inline-flex shrink-0 items-center gap-1">
                                                <Clock className="size-3" />
                                                {item.updatedAt ? formatRelativeTime(item.updatedAt) : "刚刚"}
                                            </span>
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                ) : null}

                {/* 热门电商套图精选（直达 1,173 套库） */}
                {featuredSuites.length > 0 ? (
                    <section className="space-y-4">
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                                <h2 className="text-[15px] font-semibold tracking-tight text-foreground">电商套图与模板广场</h2>
                                <span className="rounded-full border border-border bg-secondary/70 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                                    {suitesTotal.toLocaleString()} 套全品类分镜
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => navigate("/suites")}
                                className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
                            >
                                <span>逛全部套图与模板</span>
                                <ArrowRight className="size-3.5" />
                            </button>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            {featuredSuites.map((suite) => {
                                const palette =
                                    suite.palette && suite.palette.length > 0
                                        ? suite.palette
                                        : [
                                              { name: "纯白", hex: "#F5F5F7" },
                                              { name: "浅灰", hex: "#E5E5EA" },
                                              { name: "暖灰", hex: "#D1D1D6" },
                                              { name: "炭黑", hex: "#2C2C2E" },
                                          ];
                                return (
                                    <button
                                        key={suite.id}
                                        type="button"
                                        onClick={() => navigate(`/suites?suite=${encodeURIComponent(suite.id)}`)}
                                        className="apple-card group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card text-left hover:border-foreground/25"
                                    >
                                        <div className="relative h-20 w-full overflow-hidden border-b border-border/70">
                                            <div className="flex size-full">
                                                {palette.map((color, idx) => (
                                                    <div
                                                        key={`${suite.id}-c-${idx}`}
                                                        className="h-full flex-1"
                                                        style={{ backgroundColor: color.hex }}
                                                    />
                                                ))}
                                            </div>
                                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-transparent to-black/25" />
                                            <span className="absolute left-2.5 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                                                {suite.l1} · {suite.l2}
                                            </span>
                                            <span className="absolute right-2.5 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                                                {suite.shotCount} 镜
                                            </span>
                                        </div>
                                        <div className="flex flex-1 flex-col gap-1.5 px-3.5 py-3">
                                            <div className="truncate text-sm font-medium text-foreground">{suite.name}</div>
                                            <div className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                                                {suite.description || `${suite.l1} / ${suite.leaf} 商业套图分镜`}
                                            </div>
                                            <div className="mt-auto flex items-center justify-between pt-1.5 text-[11px] font-medium text-foreground/80">
                                                <span>查看分镜与一键套用</span>
                                                <ArrowUpRight className="size-3.5 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                                            </div>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                ) : null}

                {/* 灵感与套图精选（无边框高清瀑布流 + 悬停一键做同款 / 进画布） */}
                <section className="space-y-4 pb-12">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <h2 className="text-[15px] font-semibold tracking-tight text-foreground">灵感与视觉精选</h2>
                            <div className="flex flex-wrap items-center gap-1.5">
                                {availableTags.map((tag) => {
                                    const active = tag === activeTag;
                                    return (
                                        <button
                                            key={tag}
                                            type="button"
                                            onClick={() => setActiveTag(tag)}
                                            className={cn(
                                                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition",
                                                active
                                                    ? "bg-foreground text-background"
                                                    : "bg-secondary/80 text-muted-foreground hover:bg-accent hover:text-foreground",
                                            )}
                                        >
                                            {tag}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => navigate("/prompts")}
                            className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
                        >
                            <span>{t("home.viewPrompts")}</span>
                            <ArrowRight className="size-3.5" />
                        </button>
                    </div>

                    <div className="columns-2 gap-4 space-y-4 sm:columns-3 lg:columns-4 xl:columns-5">
                        {filteredShowcase.map((item, index) => (
                            <div
                                key={item.id}
                                className="group relative break-inside-avoid overflow-hidden rounded-2xl bg-card"
                            >
                                <button
                                    type="button"
                                    onClick={() => {
                                        setPreviewIndex(index);
                                        setPreviewOpen(true);
                                    }}
                                    className="block w-full cursor-pointer overflow-hidden text-left"
                                >
                                    <img
                                        src={item.coverUrl}
                                        alt={item.title}
                                        loading="lazy"
                                        className="block w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                                    />
                                </button>

                                {/* 悬停浮现毛玻璃操作栏：做同款 + 进画布 */}
                                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col justify-end bg-gradient-to-t from-black/82 via-black/45 to-transparent p-3.5 opacity-0 transition duration-200 group-hover:opacity-100">
                                    <div className="line-clamp-1 text-xs font-medium text-white">{item.title}</div>
                                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-white/75">{item.prompt}</p>
                                    <div className="pointer-events-auto mt-2.5 flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                navigate("/image", { state: { prefillPrompt: item.prompt } });
                                            }}
                                            className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-full bg-white px-2.5 py-1.5 text-[11px] font-semibold text-black transition hover:bg-white/90"
                                        >
                                            <Sparkles className="size-3" />
                                            <span>做同款</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                void openNewCanvasWithPrompt(item.prompt);
                                            }}
                                            className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-full border border-white/25 bg-black/45 px-2.5 py-1.5 text-[11px] font-medium text-white backdrop-blur-md transition hover:bg-black/65"
                                        >
                                            <span>进画布</span>
                                            <ArrowUpRight className="size-3" />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            </div>

            <Image.PreviewGroup
                preview={{
                    open: previewOpen,
                    current: previewIndex,
                    onOpenChange: setPreviewOpen,
                    onChange: setPreviewIndex,
                }}
            >
                <div className="hidden">
                    {filteredShowcase.map((item) => (
                        <Image key={item.id} src={item.coverUrl} alt={item.title} />
                    ))}
                </div>
            </Image.PreviewGroup>
        </main>
    );
}
