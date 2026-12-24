import { ArrowRight, Clock, ImagePlus, Layers, Maximize2, Plus, ShieldCheck, ShoppingBag, Sparkles, Video } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { App, Button, Image, Tag } from "antd";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { loadHistorySnapshots, type EcomHistoryItem } from "@/pages/ecom/storage";
import { formatRelativeTime } from "@/pages/ecom/utils";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useUserStore } from "@/stores/use-user-store";
import i18n from "@/i18n";
import { cn } from "@/lib/utils";

export default function IndexPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const user = useUserStore((state) => state.user);
    const projects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);

    const [promptShowcase, setPromptShowcase] = useState<Prompt[]>([]);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [ecomHistory, setEcomHistory] = useState<EcomHistoryItem[]>([]);
    const [ecomCovers, setEcomCovers] = useState<Record<string, string>>({});

    useEffect(() => {
        void fetchPrompts({ pageSize: 12 })
            .then((data) => setPromptShowcase(data.items))
            .catch((error) => message.error(error instanceof Error ? error.message : i18n.t("home.promptError")));
    }, [message]);

    useEffect(() => {
        let cancelled = false;
        void loadHistorySnapshots()
            .then((items) => {
                if (!cancelled) setEcomHistory(items.slice(0, 4));
            })
            .catch(() => {});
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

    const recentProjects = useMemo(
        () => [...projects].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 4),
        [projects],
    );

    const createAndOpenCanvas = () => {
        const id = createProject(t("canvas.defaultTitle", { count: projects.length + 1 }));
        navigate(`/canvas/${id}`);
    };

    const studioCards = [
        {
            key: "canvas",
            title: t("navigation.canvas"),
            subtitle: "自由画布编排、节点连线生成与多图精修",
            badge: "核心工作台",
            iconTone: "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300",
            icon: Maximize2,
            onClick: () => navigate("/canvas"),
        },
        {
            key: "ecom",
            title: t("navigation.ecom"),
            subtitle: "AI 识图策划、1,173 套商业套图库与批量出图",
            badge: "电商专享",
            iconTone: "bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300",
            icon: ShoppingBag,
            onClick: () => navigate("/ecom"),
        },
        {
            key: "batch",
            title: t("navigation.batch"),
            subtitle: "快捷词批量制作淘宝 SKU 图、尺寸标注与多场景",
            badge: "批量提效",
            iconTone: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
            icon: Layers,
            onClick: () => navigate("/batch"),
        },
        {
            key: "media",
            title: `${t("navigation.image")} · ${t("navigation.video")}`,
            subtitle: "单图快速出图、多参考图编辑与 AI 视频创作",
            badge: "多模态",
            iconTone: "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300",
            icon: ImagePlus,
            onClick: () => navigate("/image"),
            secondaryAction: { label: t("navigation.video"), icon: Video, onClick: () => navigate("/video") },
        },
    ];

    const hasRecentWork = recentProjects.length > 0 || ecomHistory.length > 0;

    return (
        <main className="thin-scrollbar relative h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-9 px-6 py-8 lg:py-10">
                {/* 顶部精炼启动台欢迎区（带柔和 Apple 氛围光层） */}
                <section className="relative overflow-hidden rounded-3xl border border-border bg-card px-6 py-7 shadow-xs sm:px-8 sm:py-8">
                    <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-primary/10 blur-3xl dark:bg-primary/18" />
                    <div className="pointer-events-none absolute -bottom-28 right-36 size-64 rounded-full bg-sky-500/8 blur-3xl dark:bg-sky-400/10" />
                    <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
                        <div className="max-w-2xl">
                            <div className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/75 px-3 py-1 text-xs font-medium text-muted-foreground">
                                <Sparkles className="size-3.5 text-primary" />
                                <span>{user ? `欢迎回来，${user.username}` : "AI 视觉与电商套图工作台"}</span>
                            </div>
                            <h1 className="ai-title-aurora text-3xl font-semibold tracking-tight sm:text-4xl">{t("meta.title")}</h1>
                            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                                把无限画布编排、电商商品套图流水线、多图批量处理与多模态生成放进同一套轻量工作台，打开即用。
                            </p>
                            <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                <span className="rounded-full border border-border/80 bg-background/70 px-2.5 py-0.5">1,173 套商业套图库</span>
                                <span className="rounded-full border border-border/80 bg-background/70 px-2.5 py-0.5">多模态策划 &amp; 并发出图</span>
                                <span className="rounded-full border border-border/80 bg-background/70 px-2.5 py-0.5">跨设备云端同步</span>
                            </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                            <Button type="primary" size="large" icon={<Plus className="size-4" />} onClick={createAndOpenCanvas}>
                                {t("canvas.create")}
                            </Button>
                            <Button size="large" icon={<ShoppingBag className="size-4" />} onClick={() => navigate("/ecom")}>
                                制作商品套图
                            </Button>
                            {user?.role === "admin" ? (
                                <Button size="large" icon={<ShieldCheck className="size-4" />} onClick={() => navigate("/admin")}>
                                    账号管理
                                </Button>
                            ) : null}
                        </div>
                    </div>
                </section>

                {/* 四大核心创作入口 */}
                <section className="space-y-3.5">
                    <div className="flex items-center justify-between">
                        <h2 className="text-base font-semibold tracking-tight">快速开始</h2>
                        <span className="text-xs text-muted-foreground">选择工作台立即创作</span>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {studioCards.map((card) => {
                            const Icon = card.icon;
                            return (
                                <div
                                    key={card.key}
                                    role="button"
                                    tabIndex={0}
                                    onClick={card.onClick}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            card.onClick();
                                        }
                                    }}
                                    className="apple-card group flex cursor-pointer flex-col justify-between rounded-2xl border border-border bg-card p-5 text-left hover:border-primary/35"
                                >
                                    <div>
                                        <div className="mb-4 flex items-center justify-between gap-2">
                                            <div className={cn("flex size-10 items-center justify-center rounded-xl transition-transform duration-200 group-hover:scale-105", card.iconTone)}>
                                                <Icon className="size-5" />
                                            </div>
                                            <span className="rounded-full bg-secondary/80 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                                                {card.badge}
                                            </span>
                                        </div>
                                        <h3 className="text-[15px] font-semibold text-foreground">{card.title}</h3>
                                        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{card.subtitle}</p>
                                    </div>
                                    <div className="mt-5 flex items-center justify-between border-t border-border/60 pt-3">
                                        <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground transition group-hover:translate-x-0.5">
                                            进入工作台
                                            <ArrowRight className="size-3.5" />
                                        </span>
                                        {card.secondaryAction ? (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    card.secondaryAction?.onClick();
                                                }}
                                                className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
                                            >
                                                <card.secondaryAction.icon className="size-3" />
                                                {card.secondaryAction.label}
                                            </button>
                                        ) : null}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>

                {/* 最近工作快捷续做（仅在有本地项目或套图记录时展示） */}
                {hasRecentWork ? (
                    <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                        {recentProjects.length > 0 ? (
                            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <Maximize2 className="size-4 text-muted-foreground" />
                                        <h2 className="text-sm font-semibold">最近的画布项目</h2>
                                    </div>
                                    <Button type="link" size="small" onClick={() => navigate("/canvas")}>
                                        全部 ({projects.length})
                                    </Button>
                                </div>
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    {recentProjects.map((project) => (
                                        <button
                                            key={project.id}
                                            type="button"
                                            onClick={() => navigate(`/canvas/${project.id}`)}
                                            className="group flex flex-col justify-between rounded-xl border border-border/80 bg-background/60 p-3.5 text-left transition hover:border-primary/40 hover:bg-background"
                                        >
                                            <div className="truncate text-sm font-medium text-foreground">{project.title || "未命名画布"}</div>
                                            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                                                <span>{project.nodes.length} 个节点</span>
                                                <span className="inline-flex items-center gap-1">
                                                    <Clock className="size-3" />
                                                    {formatRelativeTime(new Date(project.updatedAt).getTime())}
                                                </span>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        {ecomHistory.length > 0 ? (
                            <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-5">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <ShoppingBag className="size-4 text-muted-foreground" />
                                        <h2 className="text-sm font-semibold">最近的商品套图任务</h2>
                                    </div>
                                    <Button type="link" size="small" onClick={() => navigate("/ecom")}>
                                        前往工作台
                                    </Button>
                                </div>
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    {ecomHistory.map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => navigate("/ecom")}
                                            className="group flex items-center gap-3 rounded-xl border border-border/80 bg-background/60 p-2.5 text-left transition hover:border-primary/40 hover:bg-background"
                                        >
                                            <div className="size-12 shrink-0 overflow-hidden rounded-lg border border-border bg-secondary/50">
                                                {ecomCovers[item.id] ? (
                                                    <img src={ecomCovers[item.id]} alt={item.title} className="size-full object-cover" />
                                                ) : (
                                                    <div className="flex size-full items-center justify-center text-muted-foreground">
                                                        <Sparkles className="size-4" />
                                                    </div>
                                                )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                                                <div className="mt-1 text-[11px] text-muted-foreground">
                                                    已成图 {item.successShots}/{item.totalShots} · {formatRelativeTime(item.updatedAt)}
                                                </div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : null}
                    </section>
                ) : null}

                {/* 灵感提示词画廊 */}
                <section className="space-y-4 pb-10">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-semibold tracking-tight text-foreground">{t("home.showcaseTitle")}</h2>
                            <p className="mt-1 text-xs text-muted-foreground">{t("home.showcaseDescription")}</p>
                        </div>
                        <Button type="link" onClick={() => navigate("/prompts")} icon={<ArrowRight className="size-4" />} iconPlacement="end">
                            {t("home.viewPrompts")}
                        </Button>
                    </div>
                    <div className="grid auto-rows-[210px] gap-4 md:grid-cols-4">
                        {promptShowcase.map((item, index) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                    setPreviewIndex(index);
                                    setPreviewOpen(true);
                                }}
                                className={cn(
                                    "apple-card group relative cursor-pointer overflow-hidden rounded-2xl border border-border bg-card text-left",
                                    index === 0 && "md:col-span-2 md:row-span-2",
                                    index === 3 && "md:col-span-2",
                                )}
                            >
                                <img src={item.coverUrl} alt={item.title} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-4 text-white">
                                    <div className="mb-1.5 flex flex-wrap gap-1.5">
                                        {item.tags.slice(0, 2).map((tag) => (
                                            <Tag key={tag} variant="filled" className="m-0 rounded-full bg-white/15 px-2 text-[11px] text-white backdrop-blur">
                                                {tag}
                                            </Tag>
                                        ))}
                                    </div>
                                    <h3 className="text-sm font-medium">{item.title}</h3>
                                    <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-white/75">{item.prompt}</p>
                                </div>
                            </button>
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
                    {promptShowcase.map((item) => (
                        <Image key={item.id} src={item.coverUrl} alt={item.title} />
                    ))}
                </div>
            </Image.PreviewGroup>
        </main>
    );
}
