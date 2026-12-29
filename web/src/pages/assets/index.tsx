import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
    ArrowUpRight,
    Clock,
    Copy,
    Download,
    FolderPlus,
    History,
    Image as ImageIcon,
    Maximize2,
    PencilLine,
    Plus,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
    Upload,
    Video as VideoIcon,
} from "lucide-react";
import { App, Button, Drawer, Empty, Form, Image, Input, Modal, Pagination, Segmented, Select, Space, Spin, Tag, Tooltip, Typography } from "antd";
import { saveAs } from "file-saver";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { useCopyText } from "@/hooks/use-copy-text";
import { createCanvasNode, imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { formatBytes, readFileAsDataUrl } from "@/lib/image-utils";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/pages/ecom/utils";
import { getMediaBlob } from "@/services/file-storage";
import { getImageBlob, getImagePreviewRevision, subscribeImagePreviews, uploadImage } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { assetCoverUrl, useAssetStore, type Asset, type AssetKind, type ImageAsset } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { CanvasNodeType } from "@/types/canvas";
import { exportAssets, readAssetPackage } from "./asset-transfer";
import {
    loadUnifiedHistory,
    readHistoryItemBlob,
    resolveHistoryThumbUrl,
    type HistorySource,
    type UnifiedHistoryItem,
} from "./history-loader";

type AssetFormValues = {
    kind: AssetKind;
    title: string;
    coverUrl: string;
    tags: string[];
    source?: string;
    note?: string;
    content?: string;
};

type ImageDraft = ImageAsset["data"] | null;
type ActiveTab = "history" | "saved";

const kindOptions = ["all", "image", "video", "text"] as const;
const HISTORY_SOURCE_OPTIONS: Array<{ value: HistorySource | "all"; label: string }> = [
    { value: "all", label: "全部来源" },
    { value: "image", label: "生图工作台" },
    { value: "ecom", label: "商品套图" },
    { value: "wedding", label: "AI 婚纱照" },
    { value: "canvas", label: "无限画布" },
    { value: "video", label: "视频创作台" },
];

const SOURCE_LABELS: Record<HistorySource, string> = {
    image: "生图台",
    video: "视频台",
    ecom: "商品套图",
    wedding: "AI 婚纱照",
    canvas: "无限画布",
};

export default function AssetsPage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { message } = App.useApp();
    const { t } = useTranslation();
    const copyText = useCopyText();

    const user = useUserStore((state) => state.user);
    const canvasProjects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const assets = useAssetStore((state) => state.assets);
    const addAsset = useAssetStore((state) => state.addAsset);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const removeAsset = useAssetStore((state) => state.removeAsset);

    const [activeTab, setActiveTab] = useState<ActiveTab>(() => (searchParams.get("tab") === "saved" ? "saved" : "history"));

    // 历史作品状态
    const [historyLoading, setHistoryLoading] = useState(true);
    const [historyItems, setHistoryItems] = useState<UnifiedHistoryItem[]>([]);
    const [historySource, setHistorySource] = useState<HistorySource | "all">("all");
    const [historyKeyword, setHistoryKeyword] = useState("");
    const [historyPage, setHistoryPage] = useState(1);
    const [historyPageSize, setHistoryPageSize] = useState(24);
    const [savedHistoryIds, setSavedHistoryIds] = useState<Record<string, boolean>>({});
    const [savingHistoryId, setSavingHistoryId] = useState<string | null>(null);
    const [openingCanvasId, setOpeningCanvasId] = useState<string | null>(null);
    const [previewHistoryItem, setPreviewHistoryItem] = useState<UnifiedHistoryItem | null>(null);
    const revokeUrlsRef = useRef<string[]>([]);

    // 收藏资产状态
    const [form] = Form.useForm<AssetFormValues>();
    const coverInputRef = useRef<HTMLInputElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const assetInputRef = useRef<HTMLInputElement>(null);
    const [keyword, setKeyword] = useState("");
    const [kindFilter, setKindFilter] = useState<AssetKind | "all">("all");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(12);
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
    const [isAssetOpen, setIsAssetOpen] = useState(false);
    const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
    const [deletingAsset, setDeletingAsset] = useState<Asset | null>(null);
    const [formKind, setFormKind] = useState<AssetKind>("text");
    const [imageDraft, setImageDraft] = useState<ImageDraft>(null);
    const coverUrl = Form.useWatch("coverUrl", form) || "";
    const title = Form.useWatch("title", form) || "";
    const tags = Form.useWatch("tags", form) || [];
    const content = Form.useWatch("content", form) || "";

    const validAssets = useMemo(() => assets.filter((asset) => asset.kind === "text" || asset.kind === "image" || asset.kind === "video"), [assets]);

    const refreshHistory = useCallback(async () => {
        setHistoryLoading(true);
        try {
            const { items, revokeUrls } = await loadUnifiedHistory({
                signedIn: Boolean(user),
                canvasProjects,
            });
            revokeUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
            revokeUrlsRef.current = revokeUrls;
            setHistoryItems(items);
        } finally {
            setHistoryLoading(false);
        }
    }, [user, canvasProjects]);

    useEffect(() => {
        void refreshHistory();
        return () => {
            revokeUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
            revokeUrlsRef.current = [];
        };
    }, [refreshHistory]);

    const filteredHistory = useMemo(() => {
        const q = historyKeyword.trim().toLowerCase();
        return historyItems.filter((item) => {
            if (historySource !== "all" && item.source !== historySource) return false;
            if (!q) return true;
            return `${item.title} ${item.prompt} ${item.metaTag || ""} ${SOURCE_LABELS[item.source]}`.toLowerCase().includes(q);
        });
    }, [historyItems, historySource, historyKeyword]);

    const visibleHistory = useMemo(() => {
        const start = (historyPage - 1) * historyPageSize;
        return filteredHistory.slice(start, start + historyPageSize);
    }, [filteredHistory, historyPage, historyPageSize]);

    useEffect(() => {
        const maxPage = Math.max(1, Math.ceil(filteredHistory.length / historyPageSize));
        setHistoryPage((value) => Math.min(value, maxPage));
    }, [filteredHistory.length, historyPageSize]);

    const filteredAssets = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return validAssets.filter((asset) => {
            if (kindFilter !== "all" && asset.kind !== kindFilter) return false;
            if (!query) return true;
            return assetSearchText(asset).includes(query);
        });
    }, [validAssets, keyword, kindFilter]);

    const visibleAssets = useMemo(() => {
        const start = (page - 1) * pageSize;
        return filteredAssets.slice(start, start + pageSize);
    }, [filteredAssets, page, pageSize]);

    useEffect(() => {
        const maxPage = Math.max(1, Math.ceil(filteredAssets.length / pageSize));
        setPage((value) => Math.min(value, maxPage));
    }, [filteredAssets.length, pageSize]);

    const handleTabChange = (next: ActiveTab) => {
        setActiveTab(next);
        const params = new URLSearchParams(searchParams);
        if (next === "saved") params.set("tab", "saved");
        else params.delete("tab");
        setSearchParams(params, { replace: true });
    };

    const handleSaveHistoryToAssets = async (item: UnifiedHistoryItem) => {
        if (savingHistoryId) return;
        setSavingHistoryId(item.id);
        try {
            if (item.kind === "video") {
                addAsset({
                    kind: "video",
                    title: item.title,
                    coverUrl: "",
                    tags: [SOURCE_LABELS[item.source], "历史作品"],
                    source: SOURCE_LABELS[item.source],
                    note: item.prompt.slice(0, 160),
                    data: {
                        url: item.videoUrl || "",
                        storageKey: item.storageKey || "",
                        width: item.width || 0,
                        height: item.height || 0,
                        bytes: item.bytes || 0,
                        mimeType: item.mimeType || "video/mp4",
                    },
                    metadata: { source: item.source, prompt: item.prompt },
                });
            } else {
                const blob = await readHistoryItemBlob(item);
                if (!blob) throw new Error("未能读取图片源文件");
                const uploaded = await uploadImage(blob);
                addAsset({
                    kind: "image",
                    title: item.title,
                    coverUrl: uploaded.url,
                    tags: [SOURCE_LABELS[item.source], "历史作品"],
                    source: SOURCE_LABELS[item.source],
                    note: item.prompt.slice(0, 160),
                    data: {
                        dataUrl: uploaded.url,
                        storageKey: uploaded.storageKey,
                        width: uploaded.width,
                        height: uploaded.height,
                        bytes: uploaded.bytes,
                        mimeType: uploaded.mimeType,
                    },
                    metadata: { source: item.source, prompt: item.prompt },
                });
            }
            setSavedHistoryIds((prev) => ({ ...prev, [item.id]: true }));
            message.success("已永久收藏到「我的收藏资产」");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "收藏失败，请重试");
        } finally {
            setSavingHistoryId(null);
        }
    };

    const handleHistoryOpenInCanvas = async (item: UnifiedHistoryItem) => {
        if (item.canvasProjectId) {
            navigate(`/canvas/${item.canvasProjectId}`);
            return;
        }
        if (item.kind !== "image" || openingCanvasId) return;
        setOpeningCanvasId(item.id);
        try {
            const blob = await readHistoryItemBlob(item);
            if (!blob) throw new Error("未能读取图片源文件");
            const uploaded = await uploadImage(blob);
            const fitted = fitNodeSize(uploaded.width, uploaded.height, 340, 340);
            const projectId = createProject(item.title.slice(0, 16) || "历史作品精修");
            const node = {
                ...createCanvasNode(CanvasNodeType.Image, { x: 260, y: 200 }, { ...imageMetadata(uploaded), prompt: item.prompt || undefined }),
                ...fitted,
                title: item.title.slice(0, 20),
            };
            updateProject(projectId, { nodes: [node], connections: [] });
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "送入画布失败");
        } finally {
            setOpeningCanvasId(null);
        }
    };

    const handleHistoryRemix = (item: UnifiedHistoryItem) => {
        if (item.kind === "video") {
            navigate("/video", { state: { prefillPrompt: item.prompt || item.title } });
            return;
        }
        if (item.source === "ecom") {
            navigate("/ecom", { state: { prefillRequirement: item.prompt || item.title } });
            return;
        }
        if (item.source === "wedding") {
            navigate("/wedding", { state: { prefillNotes: item.prompt || item.title } });
            return;
        }
        navigate("/image", { state: { prefillPrompt: item.prompt || item.title } });
    };

    const handleDownloadHistory = async (item: UnifiedHistoryItem) => {
        try {
            const blob = await readHistoryItemBlob(item);
            if (!blob) {
                message.error(t("assets.downloadFailed"));
                return;
            }
            const ext = item.mimeType?.split("/")[1]?.split("+")[0] || (item.kind === "video" ? "mp4" : "png");
            saveAs(blob, `${item.title || "work"}.${ext}`);
        } catch {
            message.error(t("assets.downloadFailed"));
        }
    };

    const handleAssetOpenInCanvas = async (asset: Asset) => {
        if (asset.kind === "text") {
            const projectId = createProject(asset.title.slice(0, 16) || "资产创作");
            const textNode = createCanvasNode(CanvasNodeType.Text, { x: 220, y: 200 }, { content: asset.data.content });
            updateProject(projectId, { nodes: [{ ...textNode, title: asset.title }], connections: [] });
            navigate(`/canvas/${projectId}`);
            return;
        }
        if (asset.kind === "image") {
            try {
                const blob = await readAssetMediaBlob(asset);
                if (!blob) throw new Error("未能读取图片源文件");
                const uploaded = await uploadImage(blob);
                const fitted = fitNodeSize(uploaded.width, uploaded.height, 340, 340);
                const projectId = createProject(asset.title.slice(0, 16) || "资产精修");
                const node = {
                    ...createCanvasNode(CanvasNodeType.Image, { x: 260, y: 200 }, imageMetadata(uploaded)),
                    ...fitted,
                    title: asset.title,
                };
                updateProject(projectId, { nodes: [node], connections: [] });
                navigate(`/canvas/${projectId}`);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "送入画布失败");
            }
        }
    };

    // 收藏资产 CRUD
    const openCreate = () => {
        setEditingAsset(null);
        setImageDraft(null);
        setFormKind("text");
        form.setFieldsValue({ kind: "text", title: "", coverUrl: "", tags: [], source: t("assets.manual"), note: "", content: "" });
        setIsAssetOpen(true);
    };

    const openEdit = (asset: Asset) => {
        setEditingAsset(asset);
        setFormKind(asset.kind);
        setImageDraft(asset.kind === "image" ? asset.data : null);
        form.setFieldsValue({
            kind: asset.kind,
            title: asset.title,
            coverUrl: asset.coverUrl,
            tags: asset.tags || [],
            source: asset.source,
            note: asset.note,
            content: asset.kind === "text" ? asset.data.content : "",
        });
        setIsAssetOpen(true);
    };

    const saveAsset = async () => {
        const values = await form.validateFields();
        const base = {
            title: values.title.trim(),
            coverUrl: values.coverUrl?.trim() || (values.kind === "image" && imageDraft ? imageDraft.dataUrl : ""),
            tags: values.tags || [],
            source: values.source?.trim(),
            note: values.note?.trim(),
            metadata: editingAsset?.metadata || { source: "manual" },
        };

        if (values.kind === "text") {
            const asset = { ...base, kind: "text" as const, data: { content: (values.content || "").trim() } };
            editingAsset ? updateAsset(editingAsset.id, asset) : addAsset(asset);
        } else {
            if (!imageDraft) {
                message.error(t("assets.selectImage"));
                return;
            }
            const asset = { ...base, kind: "image" as const, data: imageDraft };
            editingAsset ? updateAsset(editingAsset.id, asset) : addAsset(asset);
        }

        message.success(editingAsset ? t("assets.updated") : t("assets.saved"));
        setIsAssetOpen(false);
    };

    const readCoverFile = async (file?: File) => {
        if (!file) return;
        const dataUrl = await readFileAsDataUrl(file);
        form.setFieldValue("coverUrl", dataUrl);
    };

    const readImageFile = async (file?: File) => {
        if (!file || !file.type.startsWith("image/")) return;
        const image = await uploadImage(file);
        const draft = { dataUrl: image.url, storageKey: image.storageKey, width: image.width, height: image.height, bytes: image.bytes, mimeType: image.mimeType };
        setImageDraft(draft);
        if (!form.getFieldValue("coverUrl")) form.setFieldValue("coverUrl", draft.dataUrl);
        if (!form.getFieldValue("title")) form.setFieldValue("title", file.name);
    };

    const copyAssetText = async (asset: Asset) => {
        if (asset.kind !== "text") return;
        copyText(asset.data.content, t("assets.textCopied"));
    };

    const downloadImage = async (asset: Asset) => {
        if (asset.kind !== "image" && asset.kind !== "video") return;
        try {
            const blob = await readAssetMediaBlob(asset);
            if (!blob) {
                message.error(t("assets.downloadFailed"));
                return;
            }
            const ext = asset.data.mimeType?.split("/")[1]?.split("+")[0] || (asset.kind === "video" ? "mp4" : "png");
            saveAs(blob, `${asset.title || "asset"}.${ext}`);
        } catch {
            message.error(t("assets.downloadFailed"));
        }
    };

    const exportAllAssets = async () => {
        if (!validAssets.length) {
            message.warning(t("assets.noneToExport"));
            return;
        }
        await exportAssets(validAssets, t("assets.packageName"));
    };

    const importAssetZip = async (file?: File) => {
        if (!file) return;
        try {
            const importedAssets = await readAssetPackage(file);
            importedAssets.forEach((asset) => {
                const payload = { ...asset } as Record<string, unknown>;
                delete payload.id;
                delete payload.createdAt;
                delete payload.updatedAt;
                addAsset(payload as Parameters<typeof addAsset>[0]);
            });
            message.success(t("assets.imported", { count: importedAssets.length }));
        } catch {
            message.error(t("assets.importFailed"));
        } finally {
            if (assetInputRef.current) assetInputRef.current.value = "";
        }
    };

    const confirmDelete = () => {
        if (!deletingAsset) return;
        removeAsset(deletingAsset.id);
        message.success(t("assets.deleted"));
        setDeletingAsset(null);
    };

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            <main className="thin-scrollbar min-h-0 flex-1 overflow-y-auto bg-background px-5 py-8 sm:px-8">
                <div className="mx-auto flex max-w-[1360px] flex-col gap-6">
                    {/* 顶部工作室标题 + 历史作品 / 收藏资产双视图切换 */}
                    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
                        <div className="space-y-1.5">
                            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{t("assets.title")}</h1>
                            <p className="text-sm text-muted-foreground">
                                自动汇总你在无限画布、商品套图、生图与视频台产出的全部历史作品，支持一键收藏、进画布精修、做同款与批量备份。
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                            <Segmented
                                size="large"
                                value={activeTab}
                                onChange={(val) => handleTabChange(val as ActiveTab)}
                                options={[
                                    {
                                        value: "history",
                                        label: (
                                            <span className="inline-flex items-center gap-1.5">
                                                <History className="size-3.5" />
                                                <span>全部生成历史 ({historyItems.length})</span>
                                            </span>
                                        ),
                                    },
                                    {
                                        value: "saved",
                                        label: (
                                            <span className="inline-flex items-center gap-1.5">
                                                <FolderPlus className="size-3.5" />
                                                <span>我的收藏资产 ({validAssets.length})</span>
                                            </span>
                                        ),
                                    },
                                ]}
                            />
                            {activeTab === "history" ? (
                                <Button size="large" icon={<RefreshCw className="size-4" />} loading={historyLoading} onClick={() => void refreshHistory()}>
                                    刷新历史
                                </Button>
                            ) : (
                                <>
                                    <Button icon={<Download className="size-4" />} onClick={() => void exportAllAssets()}>
                                        {t("assets.export")}
                                    </Button>
                                    <Button icon={<Upload className="size-4" />} onClick={() => assetInputRef.current?.click()}>
                                        {t("assets.import")}
                                    </Button>
                                    <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                                        {t("assets.add")}
                                    </Button>
                                </>
                            )}
                        </div>
                    </header>

                    {/* 视图一：全部生成历史（C 端个人作品总库） */}
                    {activeTab === "history" ? (
                        <section className="flex flex-col gap-5 pb-10">
                            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {HISTORY_SOURCE_OPTIONS.map((opt) => {
                                        const active = historySource === opt.value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                onClick={() => {
                                                    setHistorySource(opt.value);
                                                    setHistoryPage(1);
                                                }}
                                                className={cn(
                                                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                                                    active
                                                        ? "bg-foreground text-background shadow-2xs"
                                                        : "bg-secondary/75 text-muted-foreground hover:bg-accent hover:text-foreground",
                                                )}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="w-full sm:w-80">
                                    <Input
                                        allowClear
                                        prefix={<Search className="size-4 text-muted-foreground" />}
                                        value={historyKeyword}
                                        placeholder="搜索提示词、作品名或画布名..."
                                        onChange={(e) => {
                                            setHistoryKeyword(e.target.value);
                                            setHistoryPage(1);
                                        }}
                                    />
                                </div>
                            </div>

                            {historyLoading ? (
                                <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-card/40">
                                    <Spin size="large" />
                                    <span className="text-xs text-muted-foreground">正在汇总各工作台的历史作品...</span>
                                </div>
                            ) : visibleHistory.length === 0 ? (
                                <div className="flex min-h-[340px] flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-border bg-card/40 py-14">
                                    <Empty
                                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                                        description={historyKeyword || historySource !== "all" ? "没有找到符合条件的历史作品" : "还没有生成过作品，去创作一张吧"}
                                    />
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Button type="primary" onClick={() => navigate("/image")}>
                                            去快速生图
                                        </Button>
                                        <Button onClick={() => navigate("/suites")}>逛套图广场</Button>
                                        <Button onClick={() => navigate("/canvas")}>打开无限画布</Button>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                        {visibleHistory.map((item) => (
                                            <HistoryWorkCard
                                                key={item.id}
                                                item={item}
                                                saved={Boolean(savedHistoryIds[item.id])}
                                                saving={savingHistoryId === item.id}
                                                openingCanvas={openingCanvasId === item.id}
                                                onPreview={() => setPreviewHistoryItem(item)}
                                                onSave={() => void handleSaveHistoryToAssets(item)}
                                                onOpenCanvas={() => void handleHistoryOpenInCanvas(item)}
                                                onRemix={() => handleHistoryRemix(item)}
                                                onDownload={() => void handleDownloadHistory(item)}
                                            />
                                        ))}
                                    </div>

                                    {filteredHistory.length > historyPageSize ? (
                                        <div className="flex justify-center pt-4">
                                            <Pagination
                                                current={historyPage}
                                                pageSize={historyPageSize}
                                                total={filteredHistory.length}
                                                showSizeChanger
                                                pageSizeOptions={[12, 24, 48, 96]}
                                                onChange={(nextPage, nextSize) => {
                                                    setHistoryPage(nextPage);
                                                    setHistoryPageSize(nextSize);
                                                }}
                                            />
                                        </div>
                                    ) : null}
                                </>
                            )}
                        </section>
                    ) : (
                        /* 视图二：我的收藏资产库 */
                        <section className="flex flex-col gap-5 pb-10">
                            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {kindOptions.map((option) => {
                                        const active = kindFilter === option;
                                        return (
                                            <button
                                                key={option}
                                                type="button"
                                                onClick={() => {
                                                    setPage(1);
                                                    setKindFilter(option);
                                                }}
                                                className={cn(
                                                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                                                    active
                                                        ? "bg-foreground text-background shadow-2xs"
                                                        : "bg-secondary/75 text-muted-foreground hover:bg-accent hover:text-foreground",
                                                )}
                                            >
                                                {option === "all" ? t("common.all") : t(`assets.kinds.${option}`)}
                                            </button>
                                        );
                                    })}
                                </div>
                                <div className="w-full sm:w-80">
                                    <Input
                                        allowClear
                                        prefix={<Search className="size-4 text-muted-foreground" />}
                                        value={keyword}
                                        placeholder={t("assets.search")}
                                        onChange={(event) => {
                                            setPage(1);
                                            setKeyword(event.target.value);
                                        }}
                                    />
                                </div>
                            </div>

                            {visibleAssets.length > 0 ? (
                                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                    {visibleAssets.map((asset) => (
                                        <AssetCard
                                            key={asset.id}
                                            asset={asset}
                                            onOpen={() => setPreviewAsset(asset)}
                                            onOpenCanvas={() => void handleAssetOpenInCanvas(asset)}
                                            onEdit={() => openEdit(asset)}
                                            onCopy={copyAssetText}
                                            onDownload={downloadImage}
                                            onDelete={() => setDeletingAsset(asset)}
                                        />
                                    ))}
                                </div>
                            ) : (
                                <div className="flex min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 py-14">
                                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("assets.empty")} />
                                </div>
                            )}

                            {filteredAssets.length > pageSize ? (
                                <div className="flex justify-center pt-4">
                                    <Pagination
                                        current={page}
                                        pageSize={pageSize}
                                        total={filteredAssets.length}
                                        showSizeChanger
                                        pageSizeOptions={[12, 24, 48, 100]}
                                        onChange={(nextPage, nextPageSize) => {
                                            setPage(nextPage);
                                            setPageSize(nextPageSize);
                                        }}
                                    />
                                </div>
                            ) : null}
                        </section>
                    )}
                </div>
            </main>

            {/* 历史作品详情抽屉 */}
            <Drawer
                title={previewHistoryItem?.title || "作品详情"}
                open={Boolean(previewHistoryItem)}
                width={540}
                onClose={() => setPreviewHistoryItem(null)}
            >
                {previewHistoryItem ? (
                    <div className="space-y-5">
                        {previewHistoryItem.kind === "video" ? (
                            <video src={previewHistoryItem.videoUrl} controls className="aspect-video w-full rounded-xl bg-black" />
                        ) : (
                            <Image
                                src={resolveHistoryThumbUrl(previewHistoryItem)}
                                alt={previewHistoryItem.title}
                                className="w-full rounded-xl object-contain"
                            />
                        )}
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <Tag className="m-0">{SOURCE_LABELS[previewHistoryItem.source]}</Tag>
                            {previewHistoryItem.metaTag ? <Tag className="m-0">{previewHistoryItem.metaTag}</Tag> : null}
                            {previewHistoryItem.width && previewHistoryItem.height ? (
                                <Tag className="m-0">
                                    {previewHistoryItem.width}×{previewHistoryItem.height}
                                </Tag>
                            ) : null}
                            <span className="text-muted-foreground">{formatRelativeTime(previewHistoryItem.createdAt)}</span>
                        </div>
                        {previewHistoryItem.prompt ? (
                            <div className="space-y-2 rounded-2xl border border-border bg-secondary/40 p-4">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold text-foreground">生成提示词</span>
                                    <Button
                                        size="small"
                                        type="text"
                                        icon={<Copy className="size-3.5" />}
                                        onClick={() => copyText(previewHistoryItem.prompt, t("common.promptCopied"))}
                                    >
                                        复制
                                    </Button>
                                </div>
                                <p className="whitespace-pre-wrap text-xs leading-6 text-muted-foreground">{previewHistoryItem.prompt}</p>
                            </div>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="primary"
                                icon={<FolderPlus className="size-4" />}
                                loading={savingHistoryId === previewHistoryItem.id}
                                onClick={() => void handleSaveHistoryToAssets(previewHistoryItem)}
                            >
                                {savedHistoryIds[previewHistoryItem.id] ? "已收藏" : "收藏到我的资产"}
                            </Button>
                            {previewHistoryItem.kind === "image" ? (
                                <Button
                                    icon={<Maximize2 className="size-4" />}
                                    loading={openingCanvasId === previewHistoryItem.id}
                                    onClick={() => void handleHistoryOpenInCanvas(previewHistoryItem)}
                                >
                                    {previewHistoryItem.canvasProjectId ? "回到原画布" : "送入无限画布"}
                                </Button>
                            ) : null}
                            <Button icon={<Sparkles className="size-4" />} onClick={() => handleHistoryRemix(previewHistoryItem)}>
                                做同款
                            </Button>
                            <Button icon={<Download className="size-4" />} onClick={() => void handleDownloadHistory(previewHistoryItem)}>
                                下载原件
                            </Button>
                        </div>
                    </div>
                ) : null}
            </Drawer>

            {/* 新增/编辑收藏资产弹窗 */}
            <Modal
                title={editingAsset ? t("assets.edit") : t("assets.add")}
                open={isAssetOpen}
                width={980}
                onCancel={() => setIsAssetOpen(false)}
                onOk={() => void saveAsset()}
                okText={t("common.save")}
                cancelText={t("common.cancel")}
                destroyOnHidden
            >
                <div className="grid gap-6 pt-1 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Form form={form} layout="vertical" requiredMark={false} initialValues={{ kind: "text", tags: [] }}>
                        <Form.Item name="kind" label={t("assets.type")}>
                            <Select
                                options={[
                                    { label: t("assets.kinds.text"), value: "text" },
                                    { label: t("assets.kinds.image"), value: "image" },
                                ]}
                                onChange={(value) => setFormKind(value)}
                            />
                        </Form.Item>
                        <Form.Item name="title" label={t("assets.fields.title")} rules={[{ required: true, message: t("assets.fields.titleRequired") }]}>
                            <Input size="large" placeholder={t("assets.fields.titlePlaceholder")} />
                        </Form.Item>
                        <Form.Item name="coverUrl" label={t("assets.fields.coverUrl")}>
                            <Space.Compact className="w-full">
                                <Input placeholder={t("assets.fields.coverPlaceholder")} />
                                <Button icon={<Upload className="size-3.5" />} onClick={() => coverInputRef.current?.click()}>
                                    {t("common.upload")}
                                </Button>
                            </Space.Compact>
                        </Form.Item>
                        <Form.Item name="tags" label={t("assets.fields.tags")}>
                            <Select mode="tags" tokenSeparators={[",", "，"]} placeholder={t("assets.fields.tagsPlaceholder")} />
                        </Form.Item>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Form.Item name="source" label={t("assets.fields.source")}>
                                <Input placeholder={t("assets.fields.sourcePlaceholder")} />
                            </Form.Item>
                            <Form.Item name="note" label={t("assets.fields.note")}>
                                <Input placeholder={t("assets.fields.optional")} />
                            </Form.Item>
                        </div>
                        {formKind === "text" ? (
                            <Form.Item name="content" label={t("assets.fields.textContent")} rules={[{ required: true, message: t("assets.fields.textRequired") }]}>
                                <Input.TextArea rows={8} placeholder={t("assets.fields.textPlaceholder")} />
                            </Form.Item>
                        ) : (
                            <Form.Item label={t("assets.fields.imageContent")} required>
                                <div className="rounded-xl border border-dashed border-border bg-secondary/30 p-4">
                                    <Button icon={<Upload className="size-4" />} onClick={() => imageInputRef.current?.click()}>
                                        {t("assets.selectImageFile")}
                                    </Button>
                                    {imageDraft ? (
                                        <Typography.Text type="secondary" className="ml-3 text-xs">
                                            {imageDraft.width}x{imageDraft.height} · {formatBytes(imageDraft.bytes)}
                                        </Typography.Text>
                                    ) : (
                                        <Typography.Text type="secondary" className="ml-3 text-xs">
                                            {t("assets.noImageSelected")}
                                        </Typography.Text>
                                    )}
                                </div>
                            </Form.Item>
                        )}
                    </Form>
                    <div className="rounded-xl border border-border bg-muted/40 p-4">
                        <Typography.Text strong>{t("assets.preview")}</Typography.Text>
                        <div className="mt-3 overflow-hidden rounded-xl border border-border bg-card">
                            {coverUrl || imageDraft?.dataUrl ? (
                                <img src={coverUrl || imageDraft?.dataUrl} alt="" className="aspect-[4/3] w-full object-cover" />
                            ) : (
                                <div className="flex aspect-[4/3] items-center justify-center bg-secondary/60 p-5 text-center text-sm text-muted-foreground">
                                    {content || t("assets.noCover")}
                                </div>
                            )}
                            <div className="p-4">
                                <Typography.Text strong ellipsis className="block">
                                    {title || t("assets.untitled")}
                                </Typography.Text>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                    {tags.length ? (
                                        tags.map((tag) => (
                                            <Tag key={tag} className="m-0">
                                                {tag}
                                            </Tag>
                                        ))
                                    ) : (
                                        <Tag className="m-0">{t("assets.untagged")}</Tag>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readCoverFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
                <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        void readImageFile(event.target.files?.[0]);
                        event.target.value = "";
                    }}
                />
            </Modal>

            <AssetDrawer
                asset={previewAsset}
                onClose={() => setPreviewAsset(null)}
                onOpenCanvas={handleAssetOpenInCanvas}
                onCopy={copyAssetText}
                onDownload={downloadImage}
            />

            <input ref={assetInputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importAssetZip(event.target.files?.[0])} />

            <Modal
                title={t("assets.deleteTitle")}
                open={Boolean(deletingAsset)}
                onCancel={() => setDeletingAsset(null)}
                onOk={confirmDelete}
                okText={t("common.delete")}
                okButtonProps={{ danger: true }}
                cancelText={t("common.cancel")}
            >
                {t("assets.deleteConfirm", { name: deletingAsset?.title })}
            </Modal>
        </div>
    );
}

function HistoryWorkCard({
    item,
    saved,
    saving,
    openingCanvas,
    onPreview,
    onSave,
    onOpenCanvas,
    onRemix,
    onDownload,
}: {
    item: UnifiedHistoryItem;
    saved: boolean;
    saving: boolean;
    openingCanvas: boolean;
    onPreview: () => void;
    onSave: () => void;
    onOpenCanvas: () => void;
    onRemix: () => void;
    onDownload: () => void;
}) {
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const thumb = resolveHistoryThumbUrl(item);

    return (
        <article className="apple-card group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition hover:border-foreground/25">
            <div className="relative aspect-[4/3] w-full overflow-hidden bg-secondary/60">
                {item.kind === "video" ? (
                    <button type="button" onClick={onPreview} className="relative flex size-full cursor-pointer items-center justify-center bg-black">
                        {item.videoUrl ? (
                            <video src={item.videoUrl} muted playsInline preload="metadata" className="size-full object-cover" />
                        ) : (
                            <VideoIcon className="size-8 text-white/60" />
                        )}
                        <span className="absolute rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
                            点击播放视频
                        </span>
                    </button>
                ) : thumb ? (
                    <button type="button" onClick={onPreview} className="block size-full cursor-pointer overflow-hidden">
                        <img src={thumb} alt={item.title} loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                    </button>
                ) : (
                    <button type="button" onClick={onPreview} className="flex size-full cursor-pointer items-center justify-center text-muted-foreground">
                        <ImageIcon className="size-7 opacity-50" />
                    </button>
                )}

                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded-full bg-black/58 px-2.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                    {SOURCE_LABELS[item.source]}
                </span>
                <span className="pointer-events-none absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/90 backdrop-blur-md">
                    <Clock className="size-2.5" />
                    {formatRelativeTime(item.createdAt)}
                </span>
            </div>

            <div className="flex flex-1 flex-col gap-2 p-3.5">
                <button type="button" onClick={onPreview} className="line-clamp-1 cursor-pointer text-left text-sm font-semibold text-foreground hover:opacity-80">
                    {item.title}
                </button>
                {item.prompt ? (
                    <p className="line-clamp-2 min-h-[2.25rem] text-xs leading-4.5 text-muted-foreground">{item.prompt}</p>
                ) : (
                    <p className="min-h-[2.25rem] text-xs text-muted-foreground/70">
                        {item.width && item.height ? `${item.width}×${item.height}` : "点击查看大图详情"}
                        {item.metaTag ? ` · ${item.metaTag}` : ""}
                    </p>
                )}

                <div className="mt-auto flex items-center justify-between gap-1.5 border-t border-border/70 pt-2.5">
                    <div className="flex items-center gap-1.5">
                        <Button
                            size="small"
                            type={saved ? "default" : "primary"}
                            icon={<FolderPlus className="size-3.5" />}
                            loading={saving}
                            onClick={onSave}
                        >
                            {saved ? "已收藏" : "收藏"}
                        </Button>
                        {item.kind === "image" ? (
                            <Button size="small" icon={<ArrowUpRight className="size-3.5" />} loading={openingCanvas} onClick={onOpenCanvas}>
                                进画布
                            </Button>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-0.5">
                        <Tooltip title="做同款">
                            <Button size="small" type="text" icon={<Sparkles className="size-3.5" />} onClick={onRemix} />
                        </Tooltip>
                        <Tooltip title="下载原件">
                            <Button size="small" type="text" icon={<Download className="size-3.5" />} onClick={onDownload} />
                        </Tooltip>
                    </div>
                </div>
            </div>
        </article>
    );
}

function AssetCard({
    asset,
    onOpen,
    onOpenCanvas,
    onEdit,
    onCopy,
    onDownload,
    onDelete,
}: {
    asset: Asset;
    onOpen: () => void;
    onOpenCanvas: () => void;
    onEdit: () => void;
    onCopy: (asset: Asset) => void;
    onDownload: (asset: Asset) => void;
    onDelete: () => void;
}) {
    const { t } = useTranslation();
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const cover = assetCoverUrl(asset);
    const summary = assetSummary(asset);

    return (
        <article className="apple-card group flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition hover:border-foreground/25">
            <button type="button" className="relative block w-full cursor-pointer overflow-hidden text-left" onClick={onOpen}>
                {cover ? (
                    <img src={cover} alt={asset.title} className="aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                ) : (
                    <div className="flex aspect-[4/3] items-center justify-center bg-secondary/70 p-5 text-center text-xs leading-6 text-muted-foreground">
                        {asset.kind === "text" ? <span className="line-clamp-4">{asset.data.content}</span> : t("assets.noCover")}
                    </div>
                )}
                <span className="absolute left-2.5 top-2.5 rounded-full bg-black/58 px-2.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-md">
                    {t(`assets.kinds.${asset.kind}`)}
                </span>
            </button>

            <div className="flex flex-1 flex-col gap-2 p-3.5">
                <button type="button" className="block w-full cursor-pointer text-left" onClick={onOpen}>
                    <h2 className="line-clamp-1 text-sm font-semibold text-foreground">{asset.title}</h2>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{asset.source || t("assets.unknownSource")}</div>
                    <p className="mt-1.5 line-clamp-2 text-xs leading-4.5 text-muted-foreground">{summary}</p>
                </button>

                <div className="flex flex-wrap gap-1">
                    {(asset.tags || []).slice(0, 3).map((tag) => (
                        <span key={tag} className="rounded-md bg-secondary/80 px-2 py-0.5 text-[11px] text-muted-foreground">
                            {tag}
                        </span>
                    ))}
                </div>

                <div className="mt-auto flex items-center justify-between gap-1 border-t border-border/70 pt-2.5">
                    <div className="flex items-center gap-1">
                        {asset.kind !== "video" ? (
                            <Button size="small" type="primary" icon={<ArrowUpRight className="size-3.5" />} onClick={onOpenCanvas}>
                                进画布
                            </Button>
                        ) : (
                            <Button size="small" onClick={onOpen}>
                                {t("common.view")}
                            </Button>
                        )}
                    </div>
                    <div className="flex items-center gap-0.5">
                        {asset.kind !== "video" ? (
                            <Tooltip title={t("common.edit")}>
                                <Button size="small" type="text" icon={<PencilLine className="size-3.5" />} onClick={onEdit} />
                            </Tooltip>
                        ) : null}
                        {asset.kind === "text" ? (
                            <Tooltip title={t("common.copy")}>
                                <Button size="small" type="text" icon={<Copy className="size-3.5" />} onClick={() => void onCopy(asset)} />
                            </Tooltip>
                        ) : null}
                        {asset.kind === "image" || asset.kind === "video" ? (
                            <Tooltip title={t("common.download")}>
                                <Button size="small" type="text" icon={<Download className="size-3.5" />} onClick={() => onDownload(asset)} />
                            </Tooltip>
                        ) : null}
                        <Tooltip title={t("common.delete")}>
                            <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} onClick={onDelete} />
                        </Tooltip>
                    </div>
                </div>
            </div>
        </article>
    );
}

function AssetDrawer({
    asset,
    onClose,
    onOpenCanvas,
    onCopy,
    onDownload,
}: {
    asset: Asset | null;
    onClose: () => void;
    onOpenCanvas: (asset: Asset) => void;
    onCopy: (asset: Asset) => void;
    onDownload: (asset: Asset) => void;
}) {
    const { t } = useTranslation();
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const cover = asset ? asset.coverUrl || (asset.kind === "image" ? asset.data.dataUrl : "") : "";
    return (
        <Drawer title={t("assets.details")} open={Boolean(asset)} size="large" onClose={onClose}>
            {asset ? (
                <div className="space-y-5">
                    {cover ? (
                        <Image src={assetCoverUrl(asset)} preview={{ src: cover }} alt={asset.title} className="rounded-xl" />
                    ) : (
                        <div className="rounded-xl border border-border bg-muted/40 p-5 text-sm leading-6 text-muted-foreground">
                            {asset.kind === "text" ? asset.data.content : t("assets.noCover")}
                        </div>
                    )}
                    <div>
                        <Typography.Title level={4} className="!mb-2">
                            {asset.title}
                        </Typography.Title>
                        <Space size={[4, 4]} wrap>
                            <Tag>{t(`assets.kinds.${asset.kind}`)}</Tag>
                            {(asset.tags || []).map((tag) => (
                                <Tag key={tag}>{tag}</Tag>
                            ))}
                        </Space>
                    </div>
                    <div className="rounded-xl border border-border p-4">
                        <Typography.Text type="secondary" className="block text-xs">
                            {t("assets.fields.textContent")}
                        </Typography.Text>
                        {asset.kind === "text" ? (
                            <Typography.Paragraph className="mt-2 whitespace-pre-wrap">{asset.data.content}</Typography.Paragraph>
                        ) : asset.kind === "video" ? (
                            <video src={asset.data.url} controls className="mt-2 aspect-video w-full rounded-lg bg-black" />
                        ) : (
                            <Typography.Text className="mt-2 block">
                                {asset.data.width}x{asset.data.height} · {formatBytes(asset.data.bytes)} · {asset.data.mimeType}
                            </Typography.Text>
                        )}
                    </div>
                    {asset.note ? (
                        <div>
                            <Typography.Text type="secondary">{t("assets.fields.note")}</Typography.Text>
                            <Typography.Paragraph className="mt-1">{asset.note}</Typography.Paragraph>
                        </div>
                    ) : null}
                    <Space>
                        {asset.kind !== "video" ? (
                            <Button type="primary" icon={<Maximize2 className="size-4" />} onClick={() => onOpenCanvas(asset)}>
                                送入无限画布
                            </Button>
                        ) : null}
                        {asset.kind === "text" ? (
                            <Button icon={<Copy className="size-4" />} onClick={() => onCopy(asset)}>
                                {t("assets.copyText")}
                            </Button>
                        ) : null}
                        {asset.kind === "image" || asset.kind === "video" ? (
                            <Button icon={<Download className="size-4" />} onClick={() => onDownload(asset)}>
                                {asset.kind === "video" ? t("assets.downloadVideo") : t("assets.downloadImage")}
                            </Button>
                        ) : null}
                    </Space>
                </div>
            ) : null}
        </Drawer>
    );
}

async function readAssetMediaBlob(asset: Extract<Asset, { kind: "image" | "video" }>) {
    const storageKey = asset.data.storageKey;
    if (storageKey) {
        const stored = asset.kind === "image" ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
        if (stored) return stored;
    }
    const url = asset.kind === "video" ? asset.data.url : asset.data.dataUrl || asset.coverUrl;
    if (!url) return null;
    const response = await fetch(url);
    return response.ok ? response.blob() : null;
}

function assetSummary(asset: Asset) {
    if (asset.kind === "text") return asset.data.content;
    return `${asset.data.width}x${asset.data.height} · ${formatBytes(asset.data.bytes)} · ${asset.data.mimeType}`;
}

function assetSearchText(asset: Asset) {
    return [asset.title, asset.source || "", asset.note || "", (asset.tags || []).join(" "), asset.kind === "text" ? asset.data.content : asset.data.mimeType].join(" ").toLowerCase();
}
