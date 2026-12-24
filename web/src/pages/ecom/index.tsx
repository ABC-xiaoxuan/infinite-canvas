import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
    Alert,
    App,
    Button,
    Checkbox,
    Empty,
    Image,
    Input,
    InputNumber,
    Modal,
    Progress,
    Segmented,
    Select,
    Spin,
    Steps,
    Switch,
    Tag,
    Tooltip,
} from "antd";
import {
    ArrowLeft,
    BookOpen,
    Download,
    ImagePlus,
    LayoutGrid,
    Maximize2,
    Play,
    Plus,
    RefreshCw,
    Sparkles,
    Square,
    Trash2,
    Upload,
    X,
} from "lucide-react";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";

import { createZip } from "@/lib/zip";
import { runWithConcurrency } from "@/lib/batch/batch-queue";
import { dedupeFileNames, padNumber, sanitizeFileName } from "@/lib/batch/sku-mapping";
import {
    ECOM_TEMPLATES,
    LANGUAGE_OPTIONS,
    PLATFORM_PLAYBOOKS,
    RATIO_OPTIONS,
    SHOT_ROLE_META,
    SHOT_ROLES,
    type PlanMode,
    type PlatformId,
    type ShotRole,
    type SuiteKind,
} from "@/lib/ecom/catalog";
import { generateShotImage, planEcomSuite, type EcomInputImage, type PlannedShot } from "@/lib/ecom/planner";
import type { SuiteDetail } from "@/services/api/ecom";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { placeSingleShotOnCanvas, placeSuiteOnCanvas } from "@/pages/ecom/canvas-bridge";
import { SuitePickerModal } from "@/pages/ecom/components/suite-picker-modal";

type Stage = "input" | "analyzing" | "reviewing" | "generating" | "done";

const MAX_PRODUCT_IMAGES = 30;
const MAX_STYLE_REFS = 10;
const DEFAULT_CONCURRENCY = 2;
const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

const STAGE_INDEX: Record<Stage, number> = {
    input: 0,
    analyzing: 1,
    reviewing: 2,
    generating: 3,
    done: 4,
};

export default function EcomSuitePage() {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const aiConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const projects = useCanvasStore((state) => state.projects);

    const [stage, setStage] = useState<Stage>("input");
    const [productImages, setProductImages] = useState<EcomInputImage[]>([]);
    const [styleRefs, setStyleRefs] = useState<EcomInputImage[]>([]);
    const [suiteKind, setSuiteKind] = useState<SuiteKind>("main");
    const [planMode, setPlanMode] = useState<PlanMode>("ai");
    const [platform, setPlatform] = useState<PlatformId>("AUTO");
    const [requirement, setRequirement] = useState("");
    const [copyLanguage, setCopyLanguage] = useState<string>("zh-Hans");
    const [size, setSize] = useState<string>("1:1");
    const [count, setCount] = useState<number>(6);
    const [concurrency, setConcurrency] = useState<number>(DEFAULT_CONCURRENCY);
    const [expertMode, setExpertMode] = useState<boolean>(false);
    const [pixelProtected, setPixelProtected] = useState<boolean>(true);
    const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>(["hero-image", "detail-macro", "lifestyle-scene", "infographic"]);
    const [selectedSuite, setSelectedSuite] = useState<SuiteDetail | null>(null);
    const [selectedSuiteShotIds, setSelectedSuiteShotIds] = useState<string[]>([]);
    const [suiteModalOpen, setSuiteModalOpen] = useState(false);

    const [streamPreview, setStreamPreview] = useState("");
    const [productSummary, setProductSummary] = useState("");
    const [campaignStyleLock, setCampaignStyleLock] = useState("");
    const [shots, setShots] = useState<PlannedShot[]>([]);
    const [selectedShotIds, setSelectedShotIds] = useState<string[]>([]);

    const [placingShotId, setPlacingShotId] = useState<string | null>(null);
    const [canvasModalOpen, setCanvasModalOpen] = useState(false);
    const [canvasTarget, setCanvasTarget] = useState<string>("new");
    const [placingSuite, setPlacingSuite] = useState(false);
    const [dragTarget, setDragTarget] = useState<"product" | "style" | null>(null);

    const productInputRef = useRef<HTMLInputElement>(null);
    const styleRefInputRef = useRef<HTMLInputElement>(null);
    const controllerRef = useRef<AbortController | null>(null);

    const busy = stage === "analyzing" || stage === "generating";

    useEffect(() => {
        return () => {
            controllerRef.current?.abort();
        };
    }, []);

    const totals = useMemo(() => {
        const done = shots.filter((s) => s.status === "success").length;
        const failed = shots.filter((s) => s.status === "failed").length;
        const running = shots.filter((s) => s.status === "running").length;
        return { done, failed, running, total: shots.length };
    }, [shots]);

    const addFiles = (files: FileList | File[] | null, target: "product" | "style") => {
        const valid = Array.from(files || []).filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name));
        if (!valid.length) return;
        const limit = target === "product" ? MAX_PRODUCT_IMAGES : MAX_STYLE_REFS;
        const prefix = target === "product" ? "P" : "R";
        const setter = target === "product" ? setProductImages : setStyleRefs;

        setter((prev) => {
            const room = Math.max(0, limit - prev.length);
            if (!room) {
                message.warning(target === "product" ? `最多上传 ${MAX_PRODUCT_IMAGES} 张商品图` : `最多上传 ${MAX_STYLE_REFS} 张风格参考图`);
                return prev;
            }
            const appended = valid.slice(0, room).map((file, idx) => ({
                id: nanoid(),
                file,
                url: URL.createObjectURL(file),
                handle: `${prefix}${prev.length + idx + 1}`,
            }));
            return [...prev, ...appended];
        });
    };

    const dropProps = (target: "product" | "style") => ({
        onDragOver: (e: DragEvent) => {
            if (busy) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            if (dragTarget !== target) setDragTarget(target);
        },
        onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragTarget((prev) => (prev === target ? null : prev));
        },
        onDrop: (e: DragEvent) => {
            e.preventDefault();
            setDragTarget(null);
            if (!busy) addFiles(e.dataTransfer.files, target);
        },
    });

    const removeImage = (id: string, target: "product" | "style") => {
        const prefix = target === "product" ? "P" : "R";
        const setter = target === "product" ? setProductImages : setStyleRefs;
        setter((prev) =>
            prev
                .filter((item) => {
                    if (item.id === id) {
                        URL.revokeObjectURL(item.url);
                        return false;
                    }
                    return true;
                })
                .map((item, idx) => ({ ...item, handle: `${prefix}${idx + 1}` })),
        );
    };

    const ensureModelsReady = (kind: "text" | "image") => {
        const targetModel = kind === "text" ? aiConfig.textModel || aiConfig.model : aiConfig.imageModel || aiConfig.model;
        if (isAiConfigReady(aiConfig, targetModel)) return true;
        message.warning(kind === "text" ? "请先在配置中设置可用的文本/多模态模型" : "请先在配置中设置可用的生图模型");
        openConfigDialog(false, "channels");
        return false;
    };

    const startAnalyze = async () => {
        if (!productImages.length) {
            message.warning("请先上传至少一张商品实拍图");
            return;
        }
        if (planMode === "templates" && !selectedTemplateIds.length) {
            message.warning("请至少选择一个模板");
            return;
        }
        if (planMode === "suite" && (!selectedSuite || !selectedSuiteShotIds.length)) {
            message.warning("请先从套图库选择一套图和至少一个分镜");
            setSuiteModalOpen(true);
            return;
        }
        if (!ensureModelsReady("text")) return;

        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        setStreamPreview("");
        setStage("analyzing");

        try {
            const plan = await planEcomSuite({
                aiConfig,
                productImages,
                styleRefs,
                suiteKind,
                planMode,
                platform,
                requirement,
                copyLanguage,
                size,
                count,
                expertMode,
                pixelProtected,
                selectedTemplateIds,
                selectedSuite,
                selectedSuiteShotIds,
                signal: controller.signal,
                onDelta: (delta) => setStreamPreview((prev) => (prev + delta).slice(-1200)),
            });
            shots.forEach((s) => s.url && URL.revokeObjectURL(s.url));
            setProductSummary(plan.productSummary);
            setCampaignStyleLock(plan.campaignStyleLock);
            setShots(plan.shots);
            setSelectedShotIds(plan.shots.map((s) => s.id));
            setStage("reviewing");
            message.success(`已完成商品分析并规划 ${plan.shots.length} 张分镜，确认后即可批量生图`);
        } catch (error) {
            if (controller.signal.aborted) {
                message.info("已取消分析");
            } else {
                message.error(error instanceof Error ? error.message : "产品分析规划失败");
            }
            setStage(shots.length ? "reviewing" : "input");
        }
    };

    const updateShot = (id: string, patch: Partial<PlannedShot>) => {
        setShots((prev) => prev.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot)));
    };

    const removeShot = (id: string) => {
        setShots((prev) =>
            prev
                .filter((shot) => {
                    if (shot.id === id) {
                        if (shot.url) URL.revokeObjectURL(shot.url);
                        return false;
                    }
                    return true;
                })
                .map((shot, idx) => ({ ...shot, index: idx })),
        );
        setSelectedShotIds((prev) => prev.filter((item) => item !== id));
    };

    const addCustomShot = () => {
        const next: PlannedShot = {
            id: nanoid(),
            index: shots.length,
            shotRole: "SCENE",
            assetType: "lifestyle-scene",
            displayName: `补充镜头 ${shots.length + 1}`,
            headline: "",
            subheadline: "",
            size,
            pixelProtected,
            prompt: "保持商品本体完全一致，放置于契合全套风格的真实商业使用场景中，光线自然高级，突出商品主体质感与细节。",
            status: "pending",
        };
        setShots((prev) => [...prev, next]);
        setSelectedShotIds((prev) => [...prev, next.id]);
    };

    const executeShots = async (targetShots: PlannedShot[]) => {
        if (!targetShots.length) return;
        if (!ensureModelsReady("image")) return;

        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        const targetIds = new Set(targetShots.map((s) => s.id));

        setShots((prev) =>
            prev.map((shot) =>
                targetIds.has(shot.id) ? { ...shot, status: "pending", error: undefined } : shot,
            ),
        );
        setStage("generating");

        await runWithConcurrency(
            targetShots,
            concurrency,
            async (shot) => {
                if (controller.signal.aborted) return;
                updateShot(shot.id, { status: "running", error: undefined });
                try {
                    const result = await generateShotImage(
                        shot,
                        { aiConfig, campaignStyleLock, productImages, styleRefs },
                        controller.signal,
                    );
                    if (shot.url) URL.revokeObjectURL(shot.url);
                    updateShot(shot.id, { status: "success", blob: result.blob, url: result.url, width: result.width, height: result.height, error: undefined });
                } catch (error) {
                    const errText = controller.signal.aborted ? "已取消" : error instanceof Error ? error.message : "生成失败";
                    updateShot(shot.id, { status: "failed", error: errText });
                }
            },
            controller.signal,
        );

        setStage("done");
    };

    const regenerateOne = async (shot: PlannedShot) => {
        if (busy) return;
        await executeShots([shot]);
    };

    const retryFailed = async () => {
        const failed = shots.filter((s) => s.status === "failed");
        if (!failed.length) return;
        await executeShots(failed);
    };

    const downloadOne = (shot: PlannedShot) => {
        if (!shot.blob) return;
        const name = `${padNumber(shot.index + 1, 2)}_${sanitizeFileName(shot.displayName || "shot")}.png`;
        saveAs(shot.blob, name);
    };

    const downloadZip = async () => {
        const chosen = shots.filter((s) => s.status === "success" && s.blob && (!selectedShotIds.length || selectedShotIds.includes(s.id)));
        if (!chosen.length) {
            message.warning("没有可下载的成品图");
            return;
        }
        const rawNames = chosen.map((s) => `${padNumber(s.index + 1, 2)}_${sanitizeFileName(s.displayName || "shot")}.png`);
        const names = dedupeFileNames(rawNames);
        const zip = await createZip(chosen.map((s, idx) => ({ name: names[idx], data: s.blob! })));
        saveAs(zip, `商品套图-${chosen.length}张.zip`);
    };

    const editSingleInCanvas = async (shot: PlannedShot) => {
        if (!shot.blob || placingShotId) return;
        setPlacingShotId(shot.id);
        try {
            const projectId = await placeSingleShotOnCanvas({
                shot,
                productImages,
                styleRefCount: styleRefs.length,
                campaignStyleLock,
                model: aiConfig.imageModel || aiConfig.model,
                targetProjectId: "new",
                projectTitle: suiteKind === "main" ? "商品主图精修" : "商品详情精修",
            });
            message.success("已送入无限画布，可直接继续编辑");
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "进入画布失败");
        } finally {
            setPlacingShotId(null);
        }
    };

    const placeAllOnCanvas = async () => {
        setPlacingSuite(true);
        try {
            const targetShots = shots.filter((s) => s.status === "success" && s.blob && (!selectedShotIds.length || selectedShotIds.includes(s.id)));
            const projectId = await placeSuiteOnCanvas({
                shots: targetShots,
                productImages,
                styleRefCount: styleRefs.length,
                campaignStyleLock,
                model: aiConfig.imageModel || aiConfig.model,
                targetProjectId: canvasTarget,
                projectTitle: suiteKind === "main" ? "电商主图组" : "电商详情图组",
            });
            setCanvasModalOpen(false);
            message.success(`已将 ${targetShots.length} 张成品放入画布`);
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "放入画布失败");
        } finally {
            setPlacingSuite(false);
        }
    };

    const clearResults = () => {
        shots.forEach((s) => s.url && URL.revokeObjectURL(s.url));
        setShots([]);
        setSelectedShotIds([]);
        setProductSummary("");
        setCampaignStyleLock("");
        setStage("input");
    };

    const successShots = shots.filter((s) => s.status === "success" && s.blob);
    const allSuccessSelected = successShots.length > 0 && successShots.every((s) => selectedShotIds.includes(s.id));

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden">
            {/* 顶部 5 步工作流进度条 */}
            <div className="shrink-0 border-b border-border bg-card/60 px-4 py-2.5">
                <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
                    <div className="hidden items-center gap-2 text-sm font-semibold sm:flex">
                        <Sparkles className="size-4 text-primary" />
                        <span>一键生成主图 &amp; 详情图组</span>
                    </div>
                    <div className="min-w-0 flex-1">
                        <Steps
                            size="small"
                            current={STAGE_INDEX[stage]}
                            items={[
                                { title: "输入" },
                                { title: "分析中" },
                                { title: "确认规划" },
                                { title: "生成中" },
                                { title: "完成" },
                            ]}
                        />
                    </div>
                </div>
            </div>

            <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[380px_minmax(0,1fr)] lg:overflow-hidden">
                {/* 左侧商品输入与策划配置面板 */}
                <section className="thin-scrollbar flex flex-col gap-4 rounded-lg border border-border bg-card p-4 shadow-sm lg:min-h-0 lg:overflow-y-auto">
                    {/* 商品实拍图 */}
                    <div
                        {...dropProps("product")}
                        className={`rounded-lg border p-2.5 transition ${
                            dragTarget === "product" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-transparent p-0"
                        }`}
                    >
                        <div className="mb-2 flex items-center justify-between">
                            <div>
                                <div className="text-sm font-medium">产品图</div>
                                <div className="text-xs text-muted-foreground">
                                    {dragTarget === "product" ? "松开鼠标即可上传产品图" : "点击或拖拽图片到此处上传（支持多选）"}
                                </div>
                            </div>
                            <span className="text-xs text-muted-foreground">
                                {productImages.length}/{MAX_PRODUCT_IMAGES}
                            </span>
                        </div>
                        <input
                            ref={productInputRef}
                            type="file"
                            accept={IMAGE_ACCEPT}
                            multiple
                            className="hidden"
                            onChange={(e) => {
                                addFiles(e.target.files, "product");
                                e.target.value = "";
                            }}
                        />
                        <div className="thin-scrollbar grid max-h-64 grid-cols-4 gap-2 overflow-y-auto">
                            {productImages.map((img) => (
                                <div key={img.id} className="group relative aspect-square overflow-hidden rounded-md border border-border bg-muted/30">
                                    <img src={img.url} alt={img.file.name} className="size-full object-contain" />
                                    <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">{img.handle}</span>
                                    {!busy ? (
                                        <button
                                            type="button"
                                            onClick={() => removeImage(img.id, "product")}
                                            className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
                                        >
                                            <X className="size-3" />
                                        </button>
                                    ) : null}
                                </div>
                            ))}
                            {productImages.length < MAX_PRODUCT_IMAGES ? (
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => productInputRef.current?.click()}
                                    className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border text-xs text-muted-foreground transition hover:border-primary hover:text-foreground disabled:opacity-50"
                                >
                                    <Upload className="size-4" />
                                    <span>点击或拖拽</span>
                                </button>
                            ) : null}
                        </div>
                    </div>

                    {/* 主图 / 详情图 切换 */}
                    <Segmented
                        block
                        disabled={busy}
                        value={suiteKind}
                        onChange={(val) => {
                            const next = val as SuiteKind;
                            setSuiteKind(next);
                            if (next === "detail" && size === "1:1") setSize("3:4");
                            if (next === "main" && size === "3:4") setSize("1:1");
                        }}
                        options={[
                            { label: "主图组", value: "main" },
                            { label: "详情图组", value: "detail" },
                        ]}
                    />

                    {/* 规划模式：AI 智能 / 25 模板 / 1173 套图库 */}
                    <div className="flex flex-col gap-2">
                        <div className="text-xs font-medium text-muted-foreground">规划方式</div>
                        <Segmented
                            block
                            size="small"
                            disabled={busy}
                            value={planMode}
                            onChange={(val) => setPlanMode(val as PlanMode)}
                            options={[
                                { label: "AI 智能规划", value: "ai" },
                                { label: `模板 (${ECOM_TEMPLATES.length})`, value: "templates" },
                                { label: "套图库 (1173)", value: "suite" },
                            ]}
                        />

                        {planMode === "templates" ? (
                            <Select
                                mode="multiple"
                                allowClear
                                disabled={busy}
                                placeholder="选择要生成的电商模板（每选 1 个生成 1 张）"
                                value={selectedTemplateIds}
                                onChange={(vals) => setSelectedTemplateIds(vals.slice(0, 12))}
                                maxTagCount="responsive"
                                options={ECOM_TEMPLATES.map((tpl) => ({ value: tpl.id, label: `${tpl.name} (${tpl.defaultSize})` }))}
                            />
                        ) : null}

                        {planMode === "suite" ? (
                            <div className="rounded-md border border-border p-2.5">
                                {selectedSuite ? (
                                    <div className="flex flex-col gap-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-xs font-medium">{selectedSuite.name}</span>
                                            <Tag className="m-0">{selectedSuiteShotIds.length} 镜</Tag>
                                        </div>
                                        <div className="text-xs text-muted-foreground">
                                            {selectedSuite.category.l1} / {selectedSuite.category.l2}
                                        </div>
                                        <Button size="small" icon={<BookOpen className="size-3.5" />} disabled={busy} onClick={() => setSuiteModalOpen(true)}>
                                            更换套图或调整分镜
                                        </Button>
                                    </div>
                                ) : (
                                    <Button block icon={<BookOpen className="size-4" />} disabled={busy} onClick={() => setSuiteModalOpen(true)}>
                                        浏览 1,173 套内置电商套图
                                    </Button>
                                )}
                            </div>
                        ) : null}
                    </div>

                    {/* 目标平台 */}
                    <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-medium text-muted-foreground">目标平台</label>
                        <Select
                            disabled={busy}
                            value={platform}
                            onChange={(val) => setPlatform(val as PlatformId)}
                            options={Object.values(PLATFORM_PLAYBOOKS).map((item) => ({ value: item.id, label: item.name }))}
                        />
                    </div>

                    {/* 主图/详情卖点要求 */}
                    <div className="flex flex-col gap-1.5">
                        <label className="text-xs font-medium text-muted-foreground">{suiteKind === "main" ? "主图要求与卖点" : "详情页叙事与卖点"}</label>
                        <Input.TextArea
                            disabled={busy}
                            rows={3}
                            value={requirement}
                            onChange={(e) => setRequirement(e.target.value)}
                            placeholder="描述商品核心卖点、材质工艺、使用场景或平台风格偏好（留空则由 AI 识图自动提炼）"
                        />
                    </div>

                    {/* 语种 / 比例 / 数量 */}
                    <div className="grid grid-cols-2 gap-2.5">
                        <div className="flex flex-col gap-1.5">
                            <label className="text-xs font-medium text-muted-foreground">目标语言</label>
                            <Select disabled={busy} value={copyLanguage} onChange={setCopyLanguage} options={[...LANGUAGE_OPTIONS]} />
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label className="text-xs font-medium text-muted-foreground">尺寸比例</label>
                            <Select disabled={busy} value={size} onChange={setSize} options={[...RATIO_OPTIONS]} />
                        </div>
                    </div>

                    {planMode === "ai" ? (
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-medium text-muted-foreground">生成数量（1 ~ 12 张）</span>
                            <InputNumber disabled={busy} min={1} max={12} value={count} onChange={(val) => setCount(Math.min(12, Math.max(1, Number(val) || 6)))} />
                        </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-muted-foreground">同时生图并发数</span>
                        <Segmented
                            size="small"
                            disabled={busy}
                            value={concurrency}
                            onChange={(val) => setConcurrency(Number(val) || DEFAULT_CONCURRENCY)}
                            options={[
                                { label: "1 路稳妥", value: 1 },
                                { label: "2 路推荐", value: 2 },
                                { label: "3 路极速", value: 3 },
                            ]}
                        />
                    </div>

                    {/* 可选风格参考图 */}
                    <div
                        {...dropProps("style")}
                        className={`rounded-lg border p-2 transition ${
                            dragTarget === "style" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-dashed border-border/70"
                        }`}
                    >
                        <div className="mb-1.5 flex items-center justify-between">
                            <span className="text-xs font-medium text-muted-foreground">
                                {dragTarget === "style" ? "松开上传风格参考图" : "风格参考图（可选，点击或拖拽上传）"}
                            </span>
                            <span className="text-xs text-muted-foreground">
                                {styleRefs.length}/{MAX_STYLE_REFS}
                            </span>
                        </div>
                        <input
                            ref={styleRefInputRef}
                            type="file"
                            accept={IMAGE_ACCEPT}
                            multiple
                            className="hidden"
                            onChange={(e) => {
                                addFiles(e.target.files, "style");
                                e.target.value = "";
                            }}
                        />
                        <div className="thin-scrollbar flex max-h-36 flex-wrap items-center gap-2 overflow-y-auto">
                            {styleRefs.map((img) => (
                                <div key={img.id} className="group relative size-14 shrink-0 overflow-hidden rounded-md border border-border">
                                    <img src={img.url} alt={img.file.name} className="size-full object-cover" />
                                    <span className="absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[9px] text-white">{img.handle}</span>
                                    {!busy ? (
                                        <button
                                            type="button"
                                            onClick={() => removeImage(img.id, "style")}
                                            className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
                                        >
                                            <X className="size-3" />
                                        </button>
                                    ) : null}
                                </div>
                            ))}
                            {styleRefs.length < MAX_STYLE_REFS ? (
                                <Button size="small" icon={<ImagePlus className="size-3.5" />} disabled={busy} onClick={() => styleRefInputRef.current?.click()}>
                                    添加风格图
                                </Button>
                            ) : null}
                        </div>
                    </div>

                    {/* 专家模式 & 商品像素保护 */}
                    <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <div className="text-xs font-medium">专家模式</div>
                                <div className="text-[11px] text-muted-foreground">开启后推理更深入，卖点拆解与构图更细致</div>
                            </div>
                            <Switch size="small" disabled={busy} checked={expertMode} onChange={setExpertMode} />
                        </div>
                        <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
                            <div>
                                <div className="text-xs font-medium">商品像素保真</div>
                                <div className="text-[11px] text-muted-foreground">强约束保持原商品形态、配色与部件不走样</div>
                            </div>
                            <Switch size="small" disabled={busy} checked={pixelProtected} onChange={setPixelProtected} />
                        </div>
                    </div>

                    {/* 主按钮 */}
                    <div className="mt-auto flex flex-col gap-2 pt-1">
                        {stage === "analyzing" ? (
                            <Button danger block icon={<Square className="size-4" />} onClick={() => controllerRef.current?.abort()}>
                                取消分析
                            </Button>
                        ) : (
                            <Button type="primary" size="large" block icon={<Sparkles className="size-4" />} disabled={busy} onClick={() => void startAnalyze()}>
                                {shots.length ? "重新分析产品并规划" : "分析产品并规划套图"}
                            </Button>
                        )}
                    </div>
                </section>

                {/* 右侧规划确认与生成结果区 */}
                <section className="flex min-h-0 flex-col rounded-lg border border-border bg-card shadow-sm lg:overflow-hidden">
                    {stage === "input" ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
                            <div className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted/40">
                                <LayoutGrid className="size-6 text-primary" />
                            </div>
                            <div className="max-w-md space-y-1.5">
                                <h2 className="text-base font-semibold">上传商品图，一键生成整套电商主图与详情图</h2>
                                <p className="text-xs leading-relaxed text-muted-foreground">
                                    AI 先识别商品材质、结构与卖点，自动锁定全套统一配色与布光并列出分镜脚本；你确认微调文案后再并发出图，每张成品支持一键送入无限画布继续精修。
                                </p>
                            </div>
                            <div className="flex flex-wrap justify-center gap-2 text-xs text-muted-foreground">
                                <Tag>25 种商业电商模板</Tag>
                                <Tag>1,173 套内置全品类套图</Tag>
                                <Tag>6 大平台合规规则</Tag>
                                <Tag>单张 / 整套直达无限画布</Tag>
                            </div>
                        </div>
                    ) : stage === "analyzing" ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
                            <Spin size="large" />
                            <div className="text-sm font-medium">正在使用多模态模型深度分析商品特征并编排分镜...</div>
                            {streamPreview ? (
                                <pre className="max-h-56 w-full max-w-2xl overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                                    {streamPreview}
                                </pre>
                            ) : null}
                        </div>
                    ) : stage === "reviewing" ? (
                        <>
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-semibold">确认分镜规划（共 {shots.length} 张）</span>
                                    <Tag color="blue">确认后再调用生图模型</Tag>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button size="small" icon={<Plus className="size-3.5" />} onClick={addCustomShot}>
                                        新增分镜
                                    </Button>
                                    <Button type="primary" icon={<Play className="size-4" />} disabled={!shots.length} onClick={() => void executeShots(shots)}>
                                        开始批量生成（{shots.length} 张）
                                    </Button>
                                </div>
                            </div>

                            <div className="thin-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                                {productSummary ? (
                                    <Alert type="info" showIcon message="AI 商品分析结论" description={productSummary} />
                                ) : null}

                                <div className="rounded-md border border-border p-3">
                                    <div className="mb-1.5 text-xs font-medium text-muted-foreground">全局风格锁定（Campaign Style Lock · 保证整套图色调与光影统一）</div>
                                    <Input.TextArea
                                        rows={2}
                                        value={campaignStyleLock}
                                        onChange={(e) => setCampaignStyleLock(e.target.value)}
                                        placeholder="描述全套统一配色、背景材质、布光方向与字效风格"
                                    />
                                </div>

                                <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                                    {shots.map((shot, idx) => {
                                        const roleMeta = SHOT_ROLE_META[shot.shotRole] || SHOT_ROLE_META.DETAIL;
                                        return (
                                            <div key={shot.id} className="flex flex-col gap-2.5 rounded-lg border border-border p-3">
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex min-w-0 flex-1 items-center gap-2">
                                                        <span className="shrink-0 text-xs font-semibold text-muted-foreground">#{idx + 1}</span>
                                                        <Input
                                                            size="small"
                                                            value={shot.displayName}
                                                            onChange={(e) => updateShot(shot.id, { displayName: e.target.value })}
                                                            placeholder="镜头名称"
                                                        />
                                                    </div>
                                                    <Select
                                                        size="small"
                                                        className="w-28 shrink-0"
                                                        value={shot.shotRole}
                                                        onChange={(val) => updateShot(shot.id, { shotRole: val as ShotRole })}
                                                        options={SHOT_ROLES.map((role) => ({ value: role, label: SHOT_ROLE_META[role].label }))}
                                                    />
                                                    <Select
                                                        size="small"
                                                        className="w-20 shrink-0"
                                                        value={shot.size}
                                                        onChange={(val) => updateShot(shot.id, { size: val })}
                                                        options={RATIO_OPTIONS.map((r) => ({ value: r.value, label: r.value }))}
                                                    />
                                                    <Tooltip title="删除分镜">
                                                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} onClick={() => removeShot(shot.id)} />
                                                    </Tooltip>
                                                </div>

                                                <div className="grid grid-cols-2 gap-2">
                                                    <Input
                                                        size="small"
                                                        addonBefore="主标题"
                                                        value={shot.headline}
                                                        onChange={(e) => updateShot(shot.id, { headline: e.target.value })}
                                                        placeholder="留空则不出主标题"
                                                    />
                                                    <Input
                                                        size="small"
                                                        addonBefore="副标题"
                                                        value={shot.subheadline}
                                                        onChange={(e) => updateShot(shot.id, { subheadline: e.target.value })}
                                                        placeholder="留空则不出副标题"
                                                    />
                                                </div>

                                                <Input.TextArea
                                                    rows={3}
                                                    value={shot.prompt}
                                                    onChange={(e) => updateShot(shot.id, { prompt: e.target.value })}
                                                    placeholder="最终生图提示词"
                                                    className="text-xs"
                                                />

                                                <div className="flex items-center justify-between text-xs text-muted-foreground">
                                                    <Tag color={roleMeta.color} className="m-0">
                                                        {roleMeta.label} · {shot.assetType}
                                                    </Tag>
                                                    <label className="flex items-center gap-1.5">
                                                        <span>像素保真</span>
                                                        <Switch size="small" checked={shot.pixelProtected} onChange={(checked) => updateShot(shot.id, { pixelProtected: checked })} />
                                                    </label>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            {/* 生成结果顶部工具栏 */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold">生成结果</span>
                                    <span className="text-xs text-muted-foreground">
                                        成功 {totals.done} 张 · 失败 {totals.failed} 张 · 共 {totals.total} 张
                                    </span>
                                    {stage === "generating" ? (
                                        <Button size="small" danger icon={<Square className="size-3.5" />} onClick={() => controllerRef.current?.abort()}>
                                            停止生成
                                        </Button>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <Checkbox
                                        checked={allSuccessSelected}
                                        indeterminate={selectedShotIds.length > 0 && !allSuccessSelected}
                                        disabled={!successShots.length}
                                        onChange={(e) => setSelectedShotIds(e.target.checked ? successShots.map((s) => s.id) : [])}
                                    >
                                        全选
                                    </Checkbox>
                                    <Button size="small" icon={<ArrowLeft className="size-3.5" />} disabled={busy} onClick={() => setStage("reviewing")}>
                                        调整规划
                                    </Button>
                                    {totals.failed > 0 ? (
                                        <Button size="small" icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={() => void retryFailed()}>
                                            重试失败 ({totals.failed})
                                        </Button>
                                    ) : null}
                                    <Button size="small" icon={<Download className="size-3.5" />} disabled={!successShots.length} onClick={() => void downloadZip()}>
                                        批量下载
                                    </Button>
                                    <Button
                                        size="small"
                                        type="primary"
                                        icon={<Maximize2 className="size-3.5" />}
                                        disabled={!successShots.length || busy}
                                        onClick={() => setCanvasModalOpen(true)}
                                    >
                                        整套进无限画布
                                    </Button>
                                    <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={clearResults}>
                                        清空
                                    </Button>
                                </div>
                            </div>

                            {stage === "generating" ? (
                                <div className="border-b border-border px-4 py-2">
                                    <Progress
                                        size="small"
                                        percent={totals.total ? Math.round(((totals.done + totals.failed) / totals.total) * 100) : 0}
                                        status={totals.failed ? "exception" : "active"}
                                    />
                                </div>
                            ) : null}

                            <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
                                {!shots.length ? (
                                    <Empty description="暂无生成结果" className="my-20" />
                                ) : (
                                    <Image.PreviewGroup>
                                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                                            {shots.map((shot, idx) => {
                                                const roleMeta = SHOT_ROLE_META[shot.shotRole] || SHOT_ROLE_META.DETAIL;
                                                const checked = selectedShotIds.includes(shot.id);
                                                return (
                                                    <div key={shot.id} className="flex flex-col overflow-hidden rounded-lg border border-border bg-background/40">
                                                        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
                                                            <div className="flex min-w-0 items-center gap-2">
                                                                <Checkbox
                                                                    checked={checked}
                                                                    disabled={shot.status !== "success"}
                                                                    onChange={(e) =>
                                                                        setSelectedShotIds((prev) =>
                                                                            e.target.checked ? [...prev, shot.id] : prev.filter((id) => id !== shot.id),
                                                                        )
                                                                    }
                                                                />
                                                                <span className="truncate text-xs font-medium">
                                                                    {idx + 1}. {shot.displayName}
                                                                </span>
                                                            </div>
                                                            <Tag color={roleMeta.color} className="m-0 shrink-0 text-[11px]">
                                                                {roleMeta.label}
                                                            </Tag>
                                                        </div>

                                                        <div className="relative flex aspect-square items-center justify-center bg-muted/20">
                                                            {shot.status === "success" && shot.url ? (
                                                                <Image
                                                                    src={shot.url}
                                                                    alt={shot.displayName}
                                                                    className="max-h-full max-w-full object-contain"
                                                                    rootClassName="flex size-full items-center justify-center"
                                                                />
                                                            ) : shot.status === "running" ? (
                                                                <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                                                                    <Spin />
                                                                    <span>正在生成...</span>
                                                                </div>
                                                            ) : shot.status === "failed" ? (
                                                                <div className="flex flex-col items-center gap-2 px-4 text-center">
                                                                    <span className="text-xs text-destructive">{shot.error || "生成失败"}</span>
                                                                    <Button size="small" icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={() => void regenerateOne(shot)}>
                                                                        重新生成
                                                                    </Button>
                                                                </div>
                                                            ) : (
                                                                <span className="text-xs text-muted-foreground">排队等待生成...</span>
                                                            )}
                                                        </div>

                                                        <div className="flex items-center justify-between gap-2 border-t border-border p-2.5">
                                                            <Button
                                                                size="small"
                                                                type="primary"
                                                                icon={<Maximize2 className="size-3.5" />}
                                                                loading={placingShotId === shot.id}
                                                                disabled={shot.status !== "success" || !shot.blob || Boolean(placingShotId)}
                                                                onClick={() => void editSingleInCanvas(shot)}
                                                            >
                                                                进入无限画布编辑
                                                            </Button>
                                                            <div className="flex items-center gap-1">
                                                                <Tooltip title="重新生成此张">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<RefreshCw className="size-3.5" />}
                                                                        disabled={busy}
                                                                        onClick={() => void regenerateOne(shot)}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="下载此张">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Download className="size-3.5" />}
                                                                        disabled={shot.status !== "success" || !shot.blob}
                                                                        onClick={() => downloadOne(shot)}
                                                                    />
                                                                </Tooltip>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </Image.PreviewGroup>
                                )}
                            </div>
                        </>
                    )}
                </section>
            </main>

            <SuitePickerModal
                open={suiteModalOpen}
                selectedSuiteId={selectedSuite?.id}
                onClose={() => setSuiteModalOpen(false)}
                onSelect={(suite, shotIds) => {
                    setSelectedSuite(suite);
                    setSelectedSuiteShotIds(shotIds);
                    setPlanMode("suite");
                }}
            />

            <Modal
                title="整套成品放入无限画布"
                open={canvasModalOpen}
                confirmLoading={placingSuite}
                onCancel={() => setCanvasModalOpen(false)}
                onOk={() => void placeAllOnCanvas()}
                okText="放入并打开画布"
            >
                <div className="flex flex-col gap-2 py-2">
                    <div className="text-xs text-muted-foreground">将原商品图与已选中的成品图按分组排布到目标画布（每张图保留各自生成提示词，进入画布可直接二次修改）。</div>
                    <Select
                        value={canvasTarget}
                        onChange={setCanvasTarget}
                        options={[
                            { value: "new", label: "新建画布项目" },
                            ...projects.map((project) => ({ value: project.id, label: `追加到：${project.name}` })),
                        ]}
                    />
                </div>
            </Modal>
        </div>
    );
}
