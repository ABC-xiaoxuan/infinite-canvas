import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Drawer, Empty, Input, Pagination, Segmented, Select, Spin, Tag, Tooltip } from "antd";
import {
    ArrowRight,
    ArrowUpRight,
    Bookmark,
    Check,
    ChevronDown,
    ChevronUp,
    Copy,
    Eye,
    Layers,
    Palette,
    Search,
    ShoppingBag,
    Sparkles,
    X,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { createCanvasNode } from "@/lib/canvas/canvas-node-factory";
import { ECOM_TEMPLATES, SHOT_ROLE_META, type EcomTemplate, type ShotRole } from "@/lib/ecom/catalog";
import { cn } from "@/lib/utils";
import { getEcomSuite, listEcomSuites, type SuiteCategoryNode, type SuiteDetail, type SuiteIndexItem } from "@/services/api/ecom";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType } from "@/types/canvas";

const PAGE_SIZE = 24;
const FAVORITES_KEY = "infinite-canvas:ecom_suite_favorites_v1";

const HOT_KEYWORDS = ["护肤精华", "母婴服饰", "家用电器", "女装", "轻奢珠宝", "宠物用品", "保温杯", "食品饮料", "家居灯具"];

const TONE_LABELS: Record<"warm" | "cool" | "neutral", string> = {
    warm: "暖调质感",
    cool: "冷调极简",
    neutral: "中性棚拍",
};

type PlazaTab = "suites" | "templates";
type SortMode = "default" | "shots_desc" | "shots_asc";

function readFavorites(): SuiteIndexItem[] {
    try {
        const raw = window.localStorage.getItem(FAVORITES_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as SuiteIndexItem[]) : [];
    } catch {
        return [];
    }
}

function writeFavorites(items: SuiteIndexItem[]) {
    try {
        window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(items.slice(0, 200)));
    } catch {
        // Ignore quota errors.
    }
}

export default function SuitesPlazaPage() {
    const navigate = useNavigate();
    const { message } = App.useApp();
    const [searchParams, setSearchParams] = useSearchParams();
    const createProject = useCanvasStore((state) => state.createProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const scrollContainerRef = useRef<HTMLElement>(null);

    const initialTab: PlazaTab = searchParams.get("tab") === "templates" ? "templates" : "suites";
    const [activeTab, setActiveTab] = useState<PlazaTab>(initialTab);

    // 套图库筛选状态
    const [searchInput, setSearchInput] = useState(() => searchParams.get("q") || "");
    const [debouncedQuery, setDebouncedQuery] = useState(() => searchParams.get("q") || "");
    const [selectedL1, setSelectedL1] = useState(() => searchParams.get("l1") || "");
    const [selectedL2, setSelectedL2] = useState("");
    const [sortMode, setSortMode] = useState<SortMode>("default");
    const [page, setPage] = useState(1);
    const [showAllCategories, setShowAllCategories] = useState(false);
    const [onlyFavorites, setOnlyFavorites] = useState(false);

    // 数据状态
    const [loading, setLoading] = useState(false);
    const [total, setTotal] = useState(0);
    const [grandTotal, setGrandTotal] = useState(0);
    const [categories, setCategories] = useState<SuiteCategoryNode[]>([]);
    const [items, setItems] = useState<SuiteIndexItem[]>([]);
    const [favorites, setFavorites] = useState<SuiteIndexItem[]>(() => readFavorites());

    // 详情抽屉与一键套用状态
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [activeDetail, setActiveDetail] = useState<SuiteDetail | null>(null);
    const [checkedShotIds, setCheckedShotIds] = useState<string[]>([]);
    const [expandedPromptIds, setExpandedPromptIds] = useState<Record<string, boolean>>({});
    const [applyingId, setApplyingId] = useState<string | null>(null);

    // 单图模板状态
    const [templateQuery, setTemplateQuery] = useState("");
    const [pickedTemplateIds, setPickedTemplateIds] = useState<string[]>([]);

    // 搜索防抖
    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedQuery(searchInput.trim());
            setPage(1);
        }, 220);
        return () => window.clearTimeout(timer);
    }, [searchInput]);

    // 拉取 1,173 套库分页列表
    useEffect(() => {
        if (activeTab !== "suites" || onlyFavorites) return;
        let cancelled = false;
        setLoading(true);
        listEcomSuites({
            q: debouncedQuery || undefined,
            l1: selectedL1 || undefined,
            l2: selectedL2 || undefined,
            sort: sortMode,
            limit: PAGE_SIZE,
            offset: (page - 1) * PAGE_SIZE,
        })
            .then((res) => {
                if (cancelled) return;
                setTotal(res.total);
                setCategories(res.categories);
                setItems(res.items);
                const sumAll = res.categories.reduce((acc, cat) => acc + cat.count, 0);
                if (sumAll > 0) setGrandTotal(sumAll);
            })
            .catch((error) => {
                if (!cancelled) {
                    setItems([]);
                    setTotal(0);
                    message.error(error instanceof Error ? error.message : "加载套图库失败，请稍后重试");
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [activeTab, debouncedQuery, selectedL1, selectedL2, sortMode, page, onlyFavorites, message]);

    // 支持 ?suite=<id> 直开详情抽屉
    useEffect(() => {
        const suiteId = searchParams.get("suite");
        if (suiteId) {
            void openDetailDrawer(suiteId);
            const next = new URLSearchParams(searchParams);
            next.delete("suite");
            setSearchParams(next, { replace: true });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const favoriteIdSet = useMemo(() => new Set(favorites.map((item) => item.id)), [favorites]);

    const toggleFavorite = (item: SuiteIndexItem) => {
        setFavorites((prev) => {
            const exists = prev.some((entry) => entry.id === item.id);
            const next = exists ? prev.filter((entry) => entry.id !== item.id) : [item, ...prev];
            writeFavorites(next);
            message.success(exists ? "已取消收藏" : "已收藏到常用套图");
            return next;
        });
    };

    const displayedSuites = useMemo(() => {
        if (!onlyFavorites) return items;
        let list = favorites;
        if (selectedL1) list = list.filter((item) => item.l1 === selectedL1);
        if (selectedL2) list = list.filter((item) => item.l2 === selectedL2);
        if (debouncedQuery) {
            const q = debouncedQuery.toLowerCase();
            list = list.filter((item) =>
                [item.name, item.l1, item.l2, item.leaf, item.description, ...(item.keywords || [])]
                    .join(" ")
                    .toLowerCase()
                    .includes(q),
            );
        }
        if (sortMode === "shots_desc") list = [...list].sort((a, b) => b.shotCount - a.shotCount);
        if (sortMode === "shots_asc") list = [...list].sort((a, b) => a.shotCount - b.shotCount);
        return list;
    }, [onlyFavorites, items, favorites, selectedL1, selectedL2, debouncedQuery, sortMode]);

    const visibleCategories = useMemo(
        () => (showAllCategories ? categories : categories.slice(0, 12)),
        [categories, showAllCategories],
    );

    const activeL1Node = useMemo(() => categories.find((cat) => cat.l1 === selectedL1), [categories, selectedL1]);

    const filteredTemplates = useMemo(() => {
        const q = templateQuery.trim().toLowerCase();
        if (!q) return ECOM_TEMPLATES;
        return ECOM_TEMPLATES.filter((tpl) =>
            [tpl.name, tpl.id, ...tpl.keywords, tpl.camera, ...Object.values(tpl.defaults)].join(" ").toLowerCase().includes(q),
        );
    }, [templateQuery]);

    const openDetailDrawer = async (id: string) => {
        setDrawerOpen(true);
        setDetailLoading(true);
        setExpandedPromptIds({});
        try {
            const suite = await getEcomSuite(id);
            setActiveDetail(suite);
            setCheckedShotIds(suite.shots.map((shot) => shot.shotId));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载套图详情失败");
            setDrawerOpen(false);
        } finally {
            setDetailLoading(false);
        }
    };

    const handleQuickApplySuite = async (item: SuiteIndexItem) => {
        if (applyingId) return;
        setApplyingId(item.id);
        try {
            const suite = await getEcomSuite(item.id);
            navigate("/ecom", {
                state: {
                    prefillSuite: suite,
                    prefillSuiteShotIds: suite.shots.map((shot) => shot.shotId),
                },
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载套图失败，请稍后重试");
        } finally {
            setApplyingId(null);
        }
    };

    const handleApplyDetailToEcom = () => {
        if (!activeDetail || !checkedShotIds.length) return;
        navigate("/ecom", {
            state: {
                prefillSuite: activeDetail,
                prefillSuiteShotIds: checkedShotIds,
            },
        });
    };

    const handleSendDetailToCanvas = () => {
        if (!activeDetail || !checkedShotIds.length) return;
        const selectedShots = activeDetail.shots.filter((shot) => checkedShotIds.includes(shot.shotId));
        const paletteText = activeDetail.styleLock?.palette?.length
            ? activeDetail.styleLock.palette.map((c) => `${c.name}(${c.hex})`).join(" / ")
            : "";
        const briefLines = [
            `【电商套图策划方案】${activeDetail.name}`,
            `品类：${activeDetail.category.l1} / ${activeDetail.category.l2} / ${activeDetail.category.leaf}`,
            activeDetail.styleLock?.direction ? `视觉方向：${activeDetail.styleLock.direction}` : "",
            paletteText ? `推荐配色：${paletteText}` : "",
            activeDetail.styleLock?.lightingSystem ? `布光风格：${activeDetail.styleLock.lightingSystem}` : "",
            activeDetail.styleLock?.backgroundSystem ? `背景体系：${activeDetail.styleLock.backgroundSystem}` : "",
            "",
            `【已选分镜（共 ${selectedShots.length} 镜）】`,
            ...selectedShots.map(
                (shot, idx) =>
                    `${idx + 1}. ${shot.displayName}（${SHOT_ROLE_META[shot.shotRole]?.label || shot.shotRole} · ${shot.aspectRatio || "1:1"}）\n   意图：${shot.intent || "突出核心卖点"}\n   提示词要点：${shot.promptTemplate}`,
            ),
        ].filter(Boolean);

        const projectId = createProject(`套图参考 · ${activeDetail.name.slice(0, 14)}`);
        const briefNode = createCanvasNode(
            CanvasNodeType.Text,
            { x: 180, y: 180 },
            { content: briefLines.join("\n") },
        );
        const heroShot = selectedShots[0];
        const firstGenNode = createCanvasNode(
            CanvasNodeType.Image,
            { x: 640, y: 200 },
            {
                prompt: heroShot?.promptTemplate || activeDetail.name,
                size: heroShot?.aspectRatio || "1:1",
            },
        );
        updateProject(projectId, {
            nodes: [
                { ...briefNode, title: `${activeDetail.name} · 分镜参考`, width: 380, height: 420 },
                { ...firstGenNode, title: heroShot?.displayName || "首屏主图" },
            ],
            connections: [
                {
                    id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    fromNodeId: briefNode.id,
                    toNodeId: firstGenNode.id,
                },
            ],
        });
        message.success("已创建带分镜参考的无限画布项目");
        navigate(`/canvas/${projectId}`);
    };

    const toggleTemplatePick = (tplId: string) => {
        setPickedTemplateIds((prev) => {
            if (prev.includes(tplId)) return prev.filter((id) => id !== tplId);
            if (prev.length >= 12) {
                message.warning("单次最多组合 12 个商业模板");
                return prev;
            }
            return [...prev, tplId];
        });
    };

    const handleCopyHex = (hex: string) => {
        void navigator.clipboard?.writeText(hex).then(
            () => message.success(`已复制色值 ${hex}`),
            () => message.info(`色值：${hex}`),
        );
    };

    const handlePageChange = (nextPage: number) => {
        setPage(nextPage);
        scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    };

    const activeSuiteFavorite = activeDetail
        ? favoriteIdSet.has(activeDetail.id)
        : false;

    const handleToggleDetailFavorite = () => {
        if (!activeDetail) return;
        const asIndex: SuiteIndexItem = {
            id: activeDetail.id,
            name: activeDetail.name,
            l1: activeDetail.category.l1,
            l2: activeDetail.category.l2,
            leaf: activeDetail.category.leaf,
            description: activeDetail.description || "",
            shotCount: activeDetail.shots.length,
            palette: activeDetail.styleLock?.palette?.slice(0, 4),
            styleDirection: activeDetail.styleLock?.direction,
            shotPreview: activeDetail.shots.slice(0, 6).map((s) => ({
                displayName: s.displayName,
                shotRole: s.shotRole,
                aspectRatio: s.aspectRatio,
            })),
            keywords: activeDetail.category.leafKeywords?.slice(0, 4),
        };
        toggleFavorite(asIndex);
    };

    return (
        <main ref={scrollContainerRef} className="thin-scrollbar relative h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-6 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
                {/* 顶部标题与双模式切换 */}
                <header className="flex flex-col gap-5 border-b border-border pb-6">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                        <div className="space-y-1.5">
                            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary/70 px-3 py-1 text-xs font-medium text-muted-foreground">
                                <ShoppingBag className="size-3.5 text-foreground" />
                                <span>{grandTotal || 1173} 套全品类分镜库 · {ECOM_TEMPLATES.length} 种商业单图模板 · 免费浏览直达出图</span>
                            </div>
                            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">电商套图与模板广场</h1>
                            <p className="max-w-2xl text-sm text-muted-foreground">
                                不用从零写提示词。按行业挑选现成的视觉配色与分镜策划方案，一键带入商品套图工作台，上传商品实拍图即可批量生成整套主图与详情图。
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                            <Segmented
                                size="large"
                                value={activeTab}
                                onChange={(val) => {
                                    const next = val as PlazaTab;
                                    setActiveTab(next);
                                    const params = new URLSearchParams(searchParams);
                                    if (next === "templates") params.set("tab", "templates");
                                    else params.delete("tab");
                                    setSearchParams(params, { replace: true });
                                }}
                                options={[
                                    { label: `全品类套图库 (${grandTotal || 1173})`, value: "suites" },
                                    { label: `商业单图模板 (${ECOM_TEMPLATES.length})`, value: "templates" },
                                ]}
                            />
                            <Button
                                size="large"
                                icon={<ArrowUpRight className="size-4" />}
                                onClick={() => navigate("/ecom")}
                            >
                                进入商品套图台
                            </Button>
                        </div>
                    </div>

                    {/* 搜索栏 + 热门词 */}
                    {activeTab === "suites" ? (
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-wrap items-center gap-2.5">
                                <Input
                                    size="large"
                                    allowClear
                                    className="min-w-[260px] flex-1"
                                    prefix={<Search className="size-4 text-muted-foreground" />}
                                    placeholder="搜索行业、商品名或核心卖点（如：护肤精华、连衣裙、咖啡机、保温杯、儿童推车）"
                                    value={searchInput}
                                    onChange={(e) => setSearchInput(e.target.value)}
                                />
                                <Select
                                    size="large"
                                    className="w-40"
                                    value={sortMode}
                                    onChange={(val) => {
                                        setSortMode(val);
                                        setPage(1);
                                    }}
                                    options={[
                                        { value: "default", label: "默认推荐" },
                                        { value: "shots_desc", label: "分镜最多优先" },
                                        { value: "shots_asc", label: "精简快出优先" },
                                    ]}
                                />
                                <Button
                                    size="large"
                                    type={onlyFavorites ? "primary" : "default"}
                                    icon={<Bookmark className={cn("size-4", onlyFavorites && "fill-current")} />}
                                    onClick={() => {
                                        setOnlyFavorites((prev) => !prev);
                                        setPage(1);
                                    }}
                                >
                                    我的收藏 ({favorites.length})
                                </Button>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="mr-1 text-muted-foreground">热门检索：</span>
                                {HOT_KEYWORDS.map((kw) => (
                                    <button
                                        key={kw}
                                        type="button"
                                        onClick={() => {
                                            setSearchInput(kw);
                                            setOnlyFavorites(false);
                                        }}
                                        className={cn(
                                            "cursor-pointer rounded-full border px-2.5 py-0.5 transition",
                                            debouncedQuery === kw
                                                ? "border-foreground bg-foreground text-background"
                                                : "border-border bg-secondary/50 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                                        )}
                                    >
                                        {kw}
                                    </button>
                                ))}
                                {(debouncedQuery || selectedL1 || selectedL2 || onlyFavorites) ? (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSearchInput("");
                                            setDebouncedQuery("");
                                            setSelectedL1("");
                                            setSelectedL2("");
                                            setOnlyFavorites(false);
                                            setPage(1);
                                        }}
                                        className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-muted-foreground transition hover:text-foreground"
                                    >
                                        <X className="size-3" />
                                        <span>重置筛选</span>
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <Input
                                size="large"
                                allowClear
                                className="max-w-lg flex-1"
                                prefix={<Search className="size-4 text-muted-foreground" />}
                                placeholder="搜索模板名称、拍摄手法或关键词（如：白底图、爆炸图、微距特写、模特试穿）"
                                value={templateQuery}
                                onChange={(e) => setTemplateQuery(e.target.value)}
                            />
                            <div className="text-xs text-muted-foreground">
                                点击卡片可自由组合多个单图模板（最多 12 个），一次带入商品套图工作台批量生成
                            </div>
                        </div>
                    )}
                </header>

                {/* Tab 1：1,173 套全品类套图库 */}
                {activeTab === "suites" ? (
                    <section className="flex flex-col gap-5">
                        {/* 一级品类导航条 */}
                        {categories.length > 0 ? (
                            <div className="space-y-2.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedL1("");
                                            setSelectedL2("");
                                            setPage(1);
                                        }}
                                        className={cn(
                                            "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                                            !selectedL1
                                                ? "bg-foreground text-background shadow-2xs"
                                                : "bg-secondary/75 text-muted-foreground hover:bg-accent hover:text-foreground",
                                        )}
                                    >
                                        全部分类 ({grandTotal || 1173})
                                    </button>
                                    {visibleCategories.map((cat) => {
                                        const active = selectedL1 === cat.l1;
                                        return (
                                            <button
                                                key={cat.l1}
                                                type="button"
                                                onClick={() => {
                                                    setSelectedL1(active ? "" : cat.l1);
                                                    setSelectedL2("");
                                                    setPage(1);
                                                }}
                                                className={cn(
                                                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                                                    active
                                                        ? "bg-foreground text-background shadow-2xs"
                                                        : "bg-secondary/75 text-muted-foreground hover:bg-accent hover:text-foreground",
                                                )}
                                            >
                                                {cat.l1} <span className={active ? "opacity-75" : "opacity-60"}>{cat.count}</span>
                                            </button>
                                        );
                                    })}
                                    {categories.length > 12 ? (
                                        <button
                                            type="button"
                                            onClick={() => setShowAllCategories((prev) => !prev)}
                                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground"
                                        >
                                            <span>{showAllCategories ? "收起类目" : `展开全部 ${categories.length} 个行业`}</span>
                                            {showAllCategories ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                                        </button>
                                    ) : null}
                                </div>

                                {/* 二级细分品类 */}
                                {activeL1Node && activeL1Node.children.length > 0 ? (
                                    <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-border/80 bg-card/60 px-3.5 py-2.5">
                                        <span className="mr-1 text-xs font-medium text-muted-foreground">{activeL1Node.l1}细分：</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedL2("");
                                                setPage(1);
                                            }}
                                            className={cn(
                                                "cursor-pointer rounded-full px-2.5 py-1 text-xs transition",
                                                !selectedL2
                                                    ? "bg-foreground font-medium text-background"
                                                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                                            )}
                                        >
                                            全部 ({activeL1Node.count})
                                        </button>
                                        {activeL1Node.children.map((child) => {
                                            const active = selectedL2 === child.l2;
                                            return (
                                                <button
                                                    key={child.l2}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedL2(active ? "" : child.l2);
                                                        setPage(1);
                                                    }}
                                                    className={cn(
                                                        "cursor-pointer rounded-full px-2.5 py-1 text-xs transition",
                                                        active
                                                            ? "bg-foreground font-medium text-background"
                                                            : "text-muted-foreground hover:bg-accent hover:text-foreground",
                                                    )}
                                                >
                                                    {child.l2} <span className="opacity-65">{child.count}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                ) : null}
                            </div>
                        ) : null}

                        {/* 结果计数条 */}
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                            <span>
                                {onlyFavorites
                                    ? `已收藏 ${displayedSuites.length} 套常用电商方案`
                                    : `共匹配 ${total} 套商业分镜方案${selectedL1 ? ` · ${selectedL1}${selectedL2 ? ` / ${selectedL2}` : ""}` : ""}`}
                            </span>
                            {!onlyFavorites && total > PAGE_SIZE ? (
                                <span>
                                    第 {page} / {Math.ceil(total / PAGE_SIZE)} 页
                                </span>
                            ) : null}
                        </div>

                        {/* 套图卡片网格 */}
                        {loading ? (
                            <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card/40">
                                <Spin size="large" />
                                <span className="text-xs text-muted-foreground">正在加载全品类套图库...</span>
                            </div>
                        ) : displayedSuites.length === 0 ? (
                            <div className="flex min-h-[340px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 py-14">
                                <Empty
                                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                                    description={onlyFavorites ? "你还没有收藏任何套图，点击卡片右上角书签即可收藏" : "没有找到匹配的电商套图方案，换个关键词试试"}
                                />
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                {displayedSuites.map((item) => (
                                    <SuiteVisualCard
                                        key={item.id}
                                        item={item}
                                        favorited={favoriteIdSet.has(item.id)}
                                        applying={applyingId === item.id}
                                        onToggleFavorite={() => toggleFavorite(item)}
                                        onInspect={() => void openDetailDrawer(item.id)}
                                        onQuickApply={() => void handleQuickApplySuite(item)}
                                    />
                                ))}
                            </div>
                        )}

                        {/* 分页器 */}
                        {!onlyFavorites && total > PAGE_SIZE ? (
                            <div className="flex justify-center pt-4 pb-8">
                                <Pagination
                                    current={page}
                                    pageSize={PAGE_SIZE}
                                    total={total}
                                    showSizeChanger={false}
                                    showQuickJumper
                                    onChange={handlePageChange}
                                />
                            </div>
                        ) : (
                            <div className="h-6" />
                        )}
                    </section>
                ) : (
                    /* Tab 2：25 种商业单图模板 */
                    <section className="flex flex-col gap-5 pb-24">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {filteredTemplates.map((tpl) => {
                                const picked = pickedTemplateIds.includes(tpl.id);
                                return (
                                    <TemplateCard
                                        key={tpl.id}
                                        template={tpl}
                                        picked={picked}
                                        onTogglePick={() => toggleTemplatePick(tpl.id)}
                                        onSingleUse={() =>
                                            navigate("/ecom", {
                                                state: { prefillTemplateIds: [tpl.id] },
                                            })
                                        }
                                    />
                                );
                            })}
                        </div>
                        {filteredTemplates.length === 0 ? (
                            <div className="flex min-h-[280px] items-center justify-center rounded-2xl border border-dashed border-border bg-card/40">
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有找到匹配的商业单图模板" />
                            </div>
                        ) : null}
                    </section>
                )}
            </div>

            {/* 商业单图模板多选吸底悬浮条 */}
            {activeTab === "templates" && pickedTemplateIds.length > 0 ? (
                <div className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-2rem)] items-center gap-3 rounded-full border border-border bg-card/95 px-5 py-2.5 shadow-xl backdrop-blur-xl">
                    <span className="text-sm font-medium text-foreground">
                        已组合 <strong className="mx-0.5">{pickedTemplateIds.length}</strong> 个单图模板
                    </span>
                    <button
                        type="button"
                        onClick={() => setPickedTemplateIds([])}
                        className="cursor-pointer text-xs text-muted-foreground transition hover:text-foreground"
                    >
                        清空
                    </button>
                    <button
                        type="button"
                        onClick={() =>
                            navigate("/ecom", {
                                state: { prefillTemplateIds: pickedTemplateIds },
                            })
                        }
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 py-1.5 text-xs font-semibold text-background transition hover:opacity-90"
                    >
                        <span>带入商品套图生成</span>
                        <ArrowRight className="size-3.5" />
                    </button>
                </div>
            ) : null}

            {/* 右侧套图详情抽屉：配色板 + 全局风格锁 + 可勾选分镜清单 */}
            <Drawer
                open={drawerOpen}
                onClose={() => setDrawerOpen(false)}
                width={580}
                title={
                    activeDetail ? (
                        <div className="flex items-center justify-between gap-2 pr-4">
                            <span className="truncate text-base font-semibold">{activeDetail.name}</span>
                            <Button
                                size="small"
                                type={activeSuiteFavorite ? "primary" : "default"}
                                icon={<Bookmark className={cn("size-3.5", activeSuiteFavorite && "fill-current")} />}
                                onClick={handleToggleDetailFavorite}
                            >
                                {activeSuiteFavorite ? "已收藏" : "收藏"}
                            </Button>
                        </div>
                    ) : (
                        "套图分镜详情"
                    )
                }
                footer={
                    activeDetail ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                            <Button
                                icon={<Layers className="size-4" />}
                                disabled={!checkedShotIds.length}
                                onClick={handleSendDetailToCanvas}
                            >
                                送入无限画布做参考
                            </Button>
                            <Button
                                type="primary"
                                size="large"
                                icon={<Sparkles className="size-4" />}
                                disabled={!checkedShotIds.length}
                                onClick={handleApplyDetailToEcom}
                            >
                                一键套用已选 {checkedShotIds.length} 镜去出图
                            </Button>
                        </div>
                    ) : null
                }
            >
                {detailLoading ? (
                    <div className="flex h-80 flex-col items-center justify-center gap-3">
                        <Spin />
                        <span className="text-xs text-muted-foreground">正在读取完整配色与分镜策划...</span>
                    </div>
                ) : !activeDetail ? (
                    <Empty description="暂无套图详情" />
                ) : (
                    <div className="flex flex-col gap-5 pb-4">
                        {/* 基础信息与品类标签 */}
                        <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <Tag className="m-0">{activeDetail.category.l1}</Tag>
                                <Tag className="m-0">{activeDetail.category.l2}</Tag>
                                <Tag className="m-0">{activeDetail.category.leaf}</Tag>
                                <Tag className="m-0">{activeDetail.shots.length} 镜完整策划</Tag>
                            </div>
                            {activeDetail.description ? (
                                <p className="text-sm leading-6 text-muted-foreground">{activeDetail.description}</p>
                            ) : null}
                        </div>

                        {/* 视觉色卡与风格锁 */}
                        {activeDetail.styleLock ? (
                            <div className="space-y-3 rounded-2xl border border-border bg-secondary/35 p-4">
                                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                    <Palette className="size-3.5" />
                                    <span>全局视觉风格锁与专属配色</span>
                                </div>

                                {activeDetail.styleLock.palette?.length ? (
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                        {activeDetail.styleLock.palette.map((color) => (
                                            <button
                                                key={`${color.hex}-${color.name}`}
                                                type="button"
                                                onClick={() => handleCopyHex(color.hex)}
                                                className="group flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-card p-2 text-left transition hover:border-foreground/30"
                                                title={`点击复制 ${color.hex}`}
                                            >
                                                <span
                                                    className="size-7 shrink-0 rounded-lg border border-black/10 dark:border-white/15"
                                                    style={{ backgroundColor: color.hex }}
                                                />
                                                <div className="min-w-0 flex-1">
                                                    <div className="truncate text-xs font-medium text-foreground">{color.name || "主色"}</div>
                                                    <div className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                                                        <span>{color.hex}</span>
                                                        <Copy className="size-2.5 opacity-0 transition group-hover:opacity-100" />
                                                    </div>
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                ) : null}

                                <div className="space-y-1.5 text-xs leading-5 text-muted-foreground">
                                    {activeDetail.styleLock.direction ? (
                                        <div>
                                            <span className="font-medium text-foreground">视觉方向：</span>
                                            {activeDetail.styleLock.direction}
                                        </div>
                                    ) : null}
                                    {activeDetail.styleLock.lightingSystem ? (
                                        <div>
                                            <span className="font-medium text-foreground">光影布光：</span>
                                            {activeDetail.styleLock.lightingSystem}
                                        </div>
                                    ) : null}
                                    {activeDetail.styleLock.backgroundSystem ? (
                                        <div>
                                            <span className="font-medium text-foreground">背景规划：</span>
                                            {activeDetail.styleLock.backgroundSystem}
                                        </div>
                                    ) : null}
                                </div>
                            </div>
                        ) : null}

                        {/* 可勾选分镜列表 */}
                        <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                                <div className="text-sm font-semibold text-foreground">
                                    分镜结构清单（已选 {checkedShotIds.length} / {activeDetail.shots.length} 镜）
                                </div>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setCheckedShotIds(
                                            checkedShotIds.length === activeDetail.shots.length
                                                ? []
                                                : activeDetail.shots.map((s) => s.shotId),
                                        )
                                    }
                                    className="cursor-pointer text-xs font-medium text-muted-foreground transition hover:text-foreground"
                                >
                                    {checkedShotIds.length === activeDetail.shots.length ? "取消全选" : "全选全部分镜"}
                                </button>
                            </div>

                            <div className="space-y-2.5">
                                {activeDetail.shots.map((shot, idx) => {
                                    const checked = checkedShotIds.includes(shot.shotId);
                                    const roleMeta = SHOT_ROLE_META[shot.shotRole as ShotRole];
                                    const promptOpen = Boolean(expandedPromptIds[shot.shotId]);
                                    return (
                                        <div
                                            key={shot.shotId}
                                            className={cn(
                                                "rounded-2xl border p-3.5 transition",
                                                checked
                                                    ? "border-foreground/30 bg-card"
                                                    : "border-border/70 bg-secondary/20 opacity-65",
                                            )}
                                        >
                                            <div className="flex items-start gap-2.5">
                                                <Checkbox
                                                    checked={checked}
                                                    onChange={(e) =>
                                                        setCheckedShotIds((prev) =>
                                                            e.target.checked
                                                                ? [...prev, shot.shotId]
                                                                : prev.filter((id) => id !== shot.shotId),
                                                        )
                                                    }
                                                    className="mt-0.5"
                                                />
                                                <div className="min-w-0 flex-1 space-y-1.5">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className="inline-flex size-5 items-center justify-center rounded-md bg-secondary font-mono text-[11px] font-semibold text-foreground">
                                                            {String(idx + 1).padStart(2, "0")}
                                                        </span>
                                                        <span className="text-sm font-medium text-foreground">{shot.displayName}</span>
                                                        {roleMeta ? <Tag className="m-0 text-[11px]">{roleMeta.label}</Tag> : null}
                                                        {shot.aspectRatio ? <Tag className="m-0 text-[11px]">{shot.aspectRatio}</Tag> : null}
                                                        {shot.mode === "PIXEL_PROTECTED" ? (
                                                            <Tag className="m-0 text-[11px]">主体保真</Tag>
                                                        ) : null}
                                                    </div>

                                                    {shot.intent ? (
                                                        <p className="text-xs leading-5 text-muted-foreground">{shot.intent}</p>
                                                    ) : null}

                                                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground/85">
                                                        {shot.camera ? <span>机位：{shot.camera}</span> : null}
                                                        {shot.productOccupancy ? <span>主体占比：{shot.productOccupancy}</span> : null}
                                                    </div>

                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setExpandedPromptIds((prev) => ({
                                                                ...prev,
                                                                [shot.shotId]: !prev[shot.shotId],
                                                            }))
                                                        }
                                                        className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground transition hover:text-foreground"
                                                    >
                                                        <span>{promptOpen ? "收起分镜提示词模板" : "查看分镜提示词模板"}</span>
                                                        {promptOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                                                    </button>

                                                    {promptOpen ? (
                                                        <div className="mt-1.5 rounded-xl border border-border bg-secondary/45 p-2.5 font-mono text-[11px] leading-5 text-muted-foreground">
                                                            {shot.promptTemplate}
                                                        </div>
                                                    ) : null}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                )}
            </Drawer>
        </main>
    );
}

function SuiteVisualCard({
    item,
    favorited,
    applying,
    onToggleFavorite,
    onInspect,
    onQuickApply,
}: {
    item: SuiteIndexItem;
    favorited: boolean;
    applying: boolean;
    onToggleFavorite: () => void;
    onInspect: () => void;
    onQuickApply: () => void;
}) {
    const palette = item.palette && item.palette.length > 0
        ? item.palette
        : [
              { name: "纯白", hex: "#F5F5F7" },
              { name: "暖灰", hex: "#E5E5EA" },
              { name: "浅炭", hex: "#D1D1D6" },
              { name: "深墨", hex: "#2C2C2E" },
          ];
    const shots = item.shotPreview || [];

    return (
        <article className="apple-card group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition hover:border-foreground/25">
            {/* 顶部视觉色卡横幅 */}
            <div
                role="button"
                tabIndex={0}
                onClick={onInspect}
                onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onInspect();
                    }
                }}
                className="relative h-24 w-full cursor-pointer overflow-hidden border-b border-border/70"
            >
                <div className="flex size-full">
                    {palette.map((color, idx) => (
                        <div
                            key={`${item.id}-swatch-${idx}`}
                            className="h-full flex-1 transition-all duration-300 group-hover:saturate-[1.08]"
                            style={{ backgroundColor: color.hex }}
                            title={color.name ? `${color.name} ${color.hex}` : color.hex}
                        />
                    ))}
                </div>
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/38 via-transparent to-black/32" />

                {/* 顶部类目与收藏按钮 */}
                <div className="absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
                    <span className="max-w-[70%] truncate rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                        {item.l1} · {item.l2}
                    </span>
                    <div className="flex items-center gap-1.5">
                        <span className="rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                            {item.shotCount} 镜
                        </span>
                        <Tooltip title={favorited ? "取消收藏" : "收藏套图"}>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleFavorite();
                                }}
                                aria-label={favorited ? "取消收藏" : "收藏套图"}
                                className={cn(
                                    "inline-flex size-6 cursor-pointer items-center justify-center rounded-full backdrop-blur-md transition",
                                    favorited ? "bg-white text-black" : "bg-black/45 text-white hover:bg-black/70",
                                )}
                            >
                                <Bookmark className={cn("size-3", favorited && "fill-current")} />
                            </button>
                        </Tooltip>
                    </div>
                </div>

                {/* 底部色名与冷暖标签 */}
                <div className="absolute inset-x-2.5 bottom-2 flex items-center justify-between gap-2 text-[10px] text-white/90">
                    <div className="flex items-center gap-1 overflow-hidden">
                        {palette.slice(0, 3).map((c, idx) => (
                            <span key={idx} className="truncate rounded bg-black/45 px-1.5 py-0.5 backdrop-blur-sm">
                                {c.name || c.hex}
                            </span>
                        ))}
                    </div>
                    {item.tone ? (
                        <span className="shrink-0 rounded bg-black/45 px-1.5 py-0.5 backdrop-blur-sm">
                            {TONE_LABELS[item.tone]}
                        </span>
                    ) : null}
                </div>
            </div>

            {/* 卡片主体 */}
            <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="space-y-1">
                    <button
                        type="button"
                        onClick={onInspect}
                        className="line-clamp-1 cursor-pointer text-left text-[15px] font-semibold tracking-tight text-foreground transition hover:opacity-80"
                    >
                        {item.name}
                    </button>
                    <p className="line-clamp-2 min-h-[2.5rem] text-xs leading-5 text-muted-foreground">
                        {item.description || `${item.l1} / ${item.l2} / ${item.leaf} 商业套图方案`}
                    </p>
                </div>

                {/* 分镜节奏预览条 */}
                {shots.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                        {shots.slice(0, 4).map((shot, idx) => (
                            <span
                                key={`${item.id}-shot-${idx}`}
                                className="max-w-full truncate rounded-md bg-secondary/80 px-2 py-0.5 text-[11px] text-muted-foreground"
                            >
                                {idx + 1}. {shot.displayName || SHOT_ROLE_META[shot.shotRole]?.label || shot.shotRole}
                            </span>
                        ))}
                        {item.shotCount > 4 ? (
                            <span className="rounded-md bg-secondary/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                +{item.shotCount - 4} 镜
                            </span>
                        ) : null}
                    </div>
                ) : null}

                {/* 底部操作按钮 */}
                <div className="mt-auto flex items-center gap-2 pt-2">
                    <button
                        type="button"
                        onClick={onInspect}
                        className="inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary/50 px-3 text-xs font-medium text-foreground transition hover:bg-accent"
                    >
                        <Eye className="size-3.5" />
                        <span>查看分镜</span>
                    </button>
                    <button
                        type="button"
                        disabled={applying}
                        onClick={onQuickApply}
                        className="inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-foreground px-3 text-xs font-semibold text-background transition hover:opacity-90 disabled:opacity-50"
                    >
                        <Sparkles className="size-3.5" />
                        <span>{applying ? "载入中..." : "一键套用"}</span>
                    </button>
                </div>
            </div>
        </article>
    );
}

function TemplateCard({
    template,
    picked,
    onTogglePick,
    onSingleUse,
}: {
    template: EcomTemplate;
    picked: boolean;
    onTogglePick: () => void;
    onSingleUse: () => void;
}) {
    return (
        <article
            className={cn(
                "apple-card flex flex-col gap-3 rounded-2xl border bg-card p-4 transition",
                picked ? "border-foreground ring-1 ring-foreground/20" : "border-border hover:border-foreground/25",
            )}
        >
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                    <h3 className="truncate text-[15px] font-semibold text-foreground">{template.name}</h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="rounded-md bg-secondary px-2 py-0.5 font-medium text-foreground">{template.defaultSize}</span>
                        <span className="rounded-md bg-secondary/70 px-2 py-0.5">主体占比 {template.productOccupancy}</span>
                        <span className="rounded-md bg-secondary/70 px-2 py-0.5">留白 {template.whitespace}</span>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={onTogglePick}
                    className={cn(
                        "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full border transition",
                        picked
                            ? "border-foreground bg-foreground text-background"
                            : "border-border bg-secondary/60 text-muted-foreground hover:border-foreground/40 hover:text-foreground",
                    )}
                    title={picked ? "取消组合选中" : "加入多模板组合"}
                >
                    <Check className="size-3.5" />
                </button>
            </div>

            <div className="space-y-1 text-xs leading-5 text-muted-foreground">
                <div className="line-clamp-1">
                    <span className="font-medium text-foreground/85">机位构图：</span>
                    {template.camera}
                </div>
                {template.defaults?.lighting ? (
                    <div className="line-clamp-1">
                        <span className="font-medium text-foreground/85">默认光影：</span>
                        {template.defaults.lighting}
                    </div>
                ) : null}
                {template.defaults?.background ? (
                    <div className="line-clamp-1">
                        <span className="font-medium text-foreground/85">默认背景：</span>
                        {template.defaults.background}
                    </div>
                ) : null}
            </div>

            <div className="flex flex-wrap gap-1">
                {template.keywords.slice(0, 5).map((kw) => (
                    <span key={kw} className="rounded-full border border-border/80 bg-secondary/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                        {kw}
                    </span>
                ))}
            </div>

            <div className="mt-auto flex items-center gap-2 pt-2">
                <button
                    type="button"
                    onClick={onTogglePick}
                    className={cn(
                        "inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl border px-3 text-xs font-medium transition",
                        picked
                            ? "border-foreground bg-accent text-foreground"
                            : "border-border bg-secondary/50 text-foreground hover:bg-accent",
                    )}
                >
                    <span>{picked ? "已加入组合" : "加入组合"}</span>
                </button>
                <button
                    type="button"
                    onClick={onSingleUse}
                    className="inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-foreground px-3 text-xs font-semibold text-background transition hover:opacity-90"
                >
                    <Sparkles className="size-3.5" />
                    <span>直接套用</span>
                </button>
            </div>
        </article>
    );
}
