import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
    App,
    Button,
    Checkbox,
    Dropdown,
    Empty,
    Image,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    Popover,
    Progress,
    Segmented,
    Select,
    Spin,
    Switch,
    Tag,
    Tooltip,
} from "antd";
import {
    AlertCircle,
    ArrowLeft,
    BookOpen,
    Check,
    ChevronDown,
    ChevronUp,
    Clock,
    Download,
    FolderPlus,
    ImagePlus,
    Maximize2,
    PanelLeftClose,
    PanelLeftOpen,
    Pencil,
    Play,
    Plus,
    RefreshCw,
    RotateCcw,
    Settings2,
    SlidersHorizontal,
    Sparkles,
    Square,
    Trash2,
    Upload,
    Wand2,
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
import { generateShotImage, planEcomSuite, retouchShotImage, type EcomInputImage, type PlannedShot } from "@/lib/ecom/planner";
import { QUICK_RETOUCH_PRESETS, type QuickRetouchPreset } from "@/lib/quick-retouch";
import type { SuiteDetail } from "@/services/api/ecom";
import {
    modelOptionLabel,
    modelOptionName,
    selectableModelsByCapability,
    useConfigStore,
    useEffectiveConfig,
} from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { uploadImage } from "@/services/image-storage";
import { placeSingleShotOnCanvas, placeSuiteOnCanvas } from "@/pages/ecom/canvas-bridge";
import { ShotEditModal } from "@/pages/ecom/components/shot-edit-modal";
import { SuitePickerModal } from "@/pages/ecom/components/suite-picker-modal";
import {
    clearActiveDraft,
    hydrateWorkspacePayload,
    loadActiveDraft,
    loadHistorySnapshots,
    removeHistorySnapshot,
    saveActiveDraft,
    saveHistorySnapshot,
    type EcomHistoryItem,
    type EcomStage,
    type EcomWorkspaceState,
} from "@/pages/ecom/storage";
import { formatRelativeTime, formatShotError } from "@/pages/ecom/utils";

const MAX_PRODUCT_IMAGES = 30;
const MAX_STYLE_REFS = 10;
const DEFAULT_CONCURRENCY = 2;
const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

const WORKFLOW_STEPS: Array<{ key: EcomStage; label: string }> = [
    { key: "input", label: "输入" },
    { key: "analyzing", label: "分析" },
    { key: "reviewing", label: "确认规划" },
    { key: "generating", label: "生成" },
    { key: "done", label: "完成" },
];

const STAGE_INDEX: Record<EcomStage, number> = {
    input: 0,
    analyzing: 1,
    reviewing: 2,
    generating: 3,
    done: 4,
};

const QUICK_REQUIREMENT_PRESETS = [
    { label: "极简浅底高转化", text: "干净柔和的商业棚拍浅底，突出商品主体结构、材质细节与核心卖点，版式克制高级。" },
    { label: "轻奢大理石质感", text: "高端轻奢商业视觉，大理石台面与暖侧逆光，统一黑金或米金配色与精致无衬线标题。" },
    { label: "温暖生活场景", text: "自然日光家居/办公真实使用场景，原木与浅米色调，强调真实使用体验与人体工学细节。" },
    { label: "参数对比卖点", text: "重点呈现核心参数、材质工艺对比、细节微距放大与使用前后效果对比，信息清晰易读。" },
] as const;

export default function EcomSuitePage() {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const location = useLocation();
    const aiConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const user = useUserStore((state) => state.user);
    const isManagedMember = Boolean(user && user.role !== "admin");
    const projects = useCanvasStore((state) => state.projects);

    const [stage, setStage] = useState<EcomStage>("input");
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

    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [styleLockExpanded, setStyleLockExpanded] = useState(false);
    const [editingShotId, setEditingShotId] = useState<string | null>(null);

    const [placingShotId, setPlacingShotId] = useState<string | null>(null);
    const [retouchingShots, setRetouchingShots] = useState<Record<string, string>>({});
    const [canvasModalOpen, setCanvasModalOpen] = useState(false);
    const [canvasTarget, setCanvasTarget] = useState<string>("new");
    const [placingSuite, setPlacingSuite] = useState(false);
    const [dragTarget, setDragTarget] = useState<"product" | "style" | null>(null);

    const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
    const [historyItems, setHistoryItems] = useState<EcomHistoryItem[]>([]);
    const [historyCoverUrls, setHistoryCoverUrls] = useState<Record<string, string>>({});

    const productInputRef = useRef<HTMLInputElement>(null);
    const styleRefInputRef = useRef<HTMLInputElement>(null);
    const controllerRef = useRef<AbortController | null>(null);
    const hydratedRef = useRef(false);
    const latestStateRef = useRef<EcomWorkspaceState | null>(null);

    const busy = stage === "analyzing" || stage === "generating";

    const currentWorkspaceState: EcomWorkspaceState = useMemo(
        () => ({
            stage,
            productImages,
            styleRefs,
            suiteKind,
            planMode,
            platform,
            requirement,
            copyLanguage,
            size,
            count,
            concurrency,
            expertMode,
            pixelProtected,
            selectedTemplateIds,
            selectedSuite,
            selectedSuiteShotIds,
            productSummary,
            campaignStyleLock,
            shots,
            selectedShotIds,
        }),
        [
            stage,
            productImages,
            styleRefs,
            suiteKind,
            planMode,
            platform,
            requirement,
            copyLanguage,
            size,
            count,
            concurrency,
            expertMode,
            pixelProtected,
            selectedTemplateIds,
            selectedSuite,
            selectedSuiteShotIds,
            productSummary,
            campaignStyleLock,
            shots,
            selectedShotIds,
        ],
    );

    latestStateRef.current = currentWorkspaceState;

    const revokeWorkspaceUrls = (ws: Pick<EcomWorkspaceState, "productImages" | "styleRefs" | "shots"> | null) => {
        if (!ws) return;
        ws.productImages.forEach((img) => URL.revokeObjectURL(img.url));
        ws.styleRefs.forEach((img) => URL.revokeObjectURL(img.url));
        ws.shots.forEach((shot) => {
            if (shot.url) URL.revokeObjectURL(shot.url);
        });
    };

    const applyWorkspaceState = (next: EcomWorkspaceState) => {
        revokeWorkspaceUrls(latestStateRef.current);
        setStage(next.stage);
        setProductImages(next.productImages);
        setStyleRefs(next.styleRefs);
        setSuiteKind(next.suiteKind);
        setPlanMode(next.planMode);
        setPlatform(next.platform);
        setRequirement(next.requirement);
        setCopyLanguage(next.copyLanguage);
        setSize(next.size);
        setCount(next.count);
        setConcurrency(next.concurrency);
        setExpertMode(next.expertMode);
        setPixelProtected(next.pixelProtected);
        setSelectedTemplateIds(next.selectedTemplateIds);
        setSelectedSuite(next.selectedSuite);
        setSelectedSuiteShotIds(next.selectedSuiteShotIds);
        setProductSummary(next.productSummary);
        setCampaignStyleLock(next.campaignStyleLock);
        setShots(next.shots);
        setSelectedShotIds(next.selectedShotIds);
    };

    // 启动时从 IndexedDB 恢复上次未完成/已完成的工作台草稿与最近任务历史
    useEffect(() => {
        let cancelled = false;
        Promise.all([loadActiveDraft(), loadHistorySnapshots()])
            .then(([draft, history]) => {
                if (cancelled) {
                    if (draft) revokeWorkspaceUrls(draft.state);
                    return;
                }
                if (draft) {
                    applyWorkspaceState(draft.state);
                    setDraftSavedAt(draft.updatedAt);
                }
                const prefill = location.state as {
                    prefillRequirement?: string;
                    prefillSize?: string;
                    prefillFiles?: File[];
                    prefillSuite?: SuiteDetail;
                    prefillSuiteShotIds?: string[];
                    prefillTemplateIds?: string[];
                } | null;
                if (prefill?.prefillRequirement) {
                    setRequirement(prefill.prefillRequirement);
                    setStage("input");
                }
                if (prefill?.prefillSize) {
                    setSize(prefill.prefillSize);
                }
                if (prefill?.prefillFiles?.length) {
                    addFiles(prefill.prefillFiles, "product");
                    setStage("input");
                }
                if (prefill?.prefillSuite) {
                    const shotIds =
                        prefill.prefillSuiteShotIds && prefill.prefillSuiteShotIds.length > 0
                            ? prefill.prefillSuiteShotIds
                            : prefill.prefillSuite.shots.map((shot) => shot.shotId);
                    setPlanMode("suite");
                    setSelectedSuite(prefill.prefillSuite);
                    setSelectedSuiteShotIds(shotIds);
                    setStage("input");
                    setSidebarOpen(true);
                    message.success(`已套用「${prefill.prefillSuite.name}」（${shotIds.length} 镜），上传商品图即可开始出图`);
                } else if (prefill?.prefillTemplateIds?.length) {
                    const picked = prefill.prefillTemplateIds.slice(0, 12);
                    setPlanMode("templates");
                    setSelectedTemplateIds(picked);
                    setStage("input");
                    setSidebarOpen(true);
                    message.success(`已带入 ${picked.length} 个商业模板，上传商品图即可开始出图`);
                }
                if (prefill) {
                    navigate(location.pathname, { replace: true, state: null });
                }
                setHistoryItems(history);
                hydratedRef.current = true;
            })
            .catch(() => {
                if (!cancelled) hydratedRef.current = true;
            });

        return () => {
            cancelled = true;
            controllerRef.current?.abort();
            revokeWorkspaceUrls(latestStateRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 为历史任务生成封面 ObjectURL 并及时回收
    useEffect(() => {
        const nextUrls: Record<string, string> = {};
        historyItems.forEach((item) => {
            if (item.coverBlob) {
                nextUrls[item.id] = URL.createObjectURL(item.coverBlob);
            }
        });
        setHistoryCoverUrls(nextUrls);
        return () => {
            Object.values(nextUrls).forEach((url) => URL.revokeObjectURL(url));
        };
    }, [historyItems]);

    // 自动持久化工作台草稿到 IndexedDB（刷新或跳进无限画布再返回不丢数据）
    useEffect(() => {
        if (!hydratedRef.current) return;
        const timer = window.setTimeout(() => {
            void saveActiveDraft(currentWorkspaceState)
                .then(() => setDraftSavedAt(Date.now()))
                .catch(() => {
                    // 忽略本地存储写入异常，避免打断主流程
                });
        }, 450);
        return () => window.clearTimeout(timer);
    }, [currentWorkspaceState]);

    const totals = useMemo(() => {
        const done = shots.filter((s) => s.status === "success").length;
        const failed = shots.filter((s) => s.status === "failed").length;
        const running = shots.filter((s) => s.status === "running").length;
        return { done, failed, running, total: shots.length };
    }, [shots]);

    const activeTextModel = aiConfig.textModel || aiConfig.model;
    const activeImageModel = aiConfig.imageModel || aiConfig.model;
    const textModelReady = isAiConfigReady(aiConfig, activeTextModel);
    const imageModelReady = isAiConfigReady(aiConfig, activeImageModel);

    const textModelOptions = useMemo(() => {
        const list = selectableModelsByCapability(aiConfig, "text");
        return list.map((value) => ({ value, label: modelOptionLabel(aiConfig, value) }));
    }, [aiConfig]);

    const imageModelOptions = useMemo(() => {
        const list = selectableModelsByCapability(aiConfig, "image");
        return list.map((value) => ({ value, label: modelOptionLabel(aiConfig, value) }));
    }, [aiConfig]);

    const editingShot = useMemo(() => shots.find((item) => item.id === editingShotId) || null, [shots, editingShotId]);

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

    const clearImages = (target: "product" | "style") => {
        if (target === "product") {
            productImages.forEach((img) => URL.revokeObjectURL(img.url));
            setProductImages([]);
        } else {
            styleRefs.forEach((img) => URL.revokeObjectURL(img.url));
            setStyleRefs([]);
        }
    };

    const ensureModelsReady = (kind: "text" | "image") => {
        const targetModel = kind === "text" ? activeTextModel : activeImageModel;
        if (isAiConfigReady(aiConfig, targetModel)) return true;
        if (isManagedMember) {
            message.warning(kind === "text" ? "管理员尚未配置可用的文本/多模态模型，请联系管理员在后台设置" : "管理员尚未配置可用的生图模型，请联系管理员在后台设置");
            return false;
        }
        message.warning(kind === "text" ? "请先登录账号，或在配置中设置可用的文本/多模态模型" : "请先登录账号，或在配置中设置可用的生图模型");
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
            setStyleLockExpanded(false);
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
            prev.map((shot) => (targetIds.has(shot.id) ? { ...shot, status: "pending", error: undefined } : shot)),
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
                    updateShot(shot.id, {
                        status: "success",
                        blob: result.blob,
                        url: result.url,
                        width: result.width,
                        height: result.height,
                        error: undefined,
                    });
                } catch (error) {
                    const errText = controller.signal.aborted ? "已取消" : error instanceof Error ? error.message : "生成失败";
                    updateShot(shot.id, { status: "failed", error: errText });
                }
            },
            controller.signal,
        );

        setStage("done");
        window.setTimeout(() => {
            if (!latestStateRef.current) return;
            void saveHistorySnapshot({ ...latestStateRef.current, stage: "done" })
                .then(() => loadHistorySnapshots())
                .then((items) => setHistoryItems(items))
                .catch(() => {});
        }, 120);
    };

    const addAsset = useAssetStore((state) => state.addAsset);
    const saveShotToAssets = async (shot: PlannedShot) => {
        if (!shot.blob) return;
        try {
            const uploaded = await uploadImage(shot.blob);
            addAsset({
                kind: "image",
                title: shot.displayName || `商品套图 #${shot.index + 1}`,
                coverUrl: uploaded.url,
                tags: ["商品套图", SHOT_ROLE_META[shot.shotRole]?.label || shot.shotRole],
                source: "商品套图",
                note: shot.headline || shot.prompt.slice(0, 120),
                data: {
                    dataUrl: uploaded.url,
                    storageKey: uploaded.storageKey,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                },
                metadata: { source: "ecom", shotId: shot.id, prompt: shot.prompt },
            });
            message.success(`「${shot.displayName}」已收藏到我的资产`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "收藏到我的资产失败");
        }
    };

    const regenerateOne = async (shot: PlannedShot) => {
        if (busy) return;
        await executeShots([shot]);
    };

    const handleQuickRetouchShot = async (shot: PlannedShot, preset: QuickRetouchPreset) => {
        if (busy || !shot.blob || retouchingShots[shot.id]) return;
        if (!ensureModelsReady("image")) return;

        setRetouchingShots((prev) => ({ ...prev, [shot.id]: preset.label }));
        try {
            const result = await retouchShotImage(shot, preset.prompt, {
                aiConfig,
                productImages,
                preferredResolution: preset.preferredResolution,
            });
            if (shot.url) URL.revokeObjectURL(shot.url);
            updateShot(shot.id, {
                status: "success",
                blob: result.blob,
                url: result.url,
                width: result.width,
                height: result.height,
                error: undefined,
            });
            message.success(`「${shot.displayName}」已完成「${preset.label}」`);
            window.setTimeout(() => {
                if (!latestStateRef.current) return;
                void saveHistorySnapshot({ ...latestStateRef.current, stage: "done" })
                    .then(() => loadHistorySnapshots())
                    .then((items) => setHistoryItems(items))
                    .catch(() => {});
            }, 120);
        } catch (error) {
            const errText = error instanceof Error ? error.message : "一键修图失败";
            message.error(`「${shot.displayName}」${preset.label}失败：${errText}`);
        } finally {
            setRetouchingShots((prev) => {
                const next = { ...prev };
                delete next[shot.id];
                return next;
            });
        }
    };

    const handleSaveEditedShot = (shotId: string, patch: Partial<PlannedShot>, regenerate: boolean) => {
        const existing = shots.find((item) => item.id === shotId);
        if (!existing) return;
        updateShot(shotId, patch);
        if (regenerate && !busy) {
            void executeShots([{ ...existing, ...patch }]);
        } else {
            message.success("已更新该分镜文案与提示词");
        }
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
            // 跳转前立即保存一次草稿，确保切回 /ecom 时整套图完好无损
            await saveActiveDraft(currentWorkspaceState).catch(() => {});
            const projectId = await placeSingleShotOnCanvas({
                shot,
                productImages,
                styleRefCount: styleRefs.length,
                campaignStyleLock,
                model: activeImageModel,
                targetProjectId: "new",
                projectTitle: suiteKind === "main" ? "商品主图精修" : "商品详情精修",
            });
            message.success("已送入无限画布，随时可返回继续挑图");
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
            await saveActiveDraft(currentWorkspaceState).catch(() => {});
            const targetShots = shots.filter((s) => s.status === "success" && s.blob && (!selectedShotIds.length || selectedShotIds.includes(s.id)));
            const projectId = await placeSuiteOnCanvas({
                shots: targetShots,
                productImages,
                styleRefCount: styleRefs.length,
                campaignStyleLock,
                model: activeImageModel,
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

    const clearResultsOnly = () => {
        shots.forEach((s) => s.url && URL.revokeObjectURL(s.url));
        setShots([]);
        setSelectedShotIds([]);
        setProductSummary("");
        setCampaignStyleLock("");
        setStage("input");
    };

    const resetEntireWorkspace = async () => {
        controllerRef.current?.abort();
        revokeWorkspaceUrls(latestStateRef.current);
        setProductImages([]);
        setStyleRefs([]);
        setRequirement("");
        setShots([]);
        setSelectedShotIds([]);
        setProductSummary("");
        setCampaignStyleLock("");
        setStage("input");
        setDraftSavedAt(null);
        await clearActiveDraft().catch(() => {});
        message.success("已开启新的空白套图任务");
    };

    const restoreHistoryItem = (item: EcomHistoryItem) => {
        if (busy) return;
        const hydrated = hydrateWorkspacePayload(item.payload);
        applyWorkspaceState(hydrated);
        message.success(`已恢复套图任务：${item.title}`);
    };

    const deleteHistoryItem = async (id: string) => {
        const next = await removeHistorySnapshot(id);
        setHistoryItems(next);
    };

    const successShots = shots.filter((s) => s.status === "success" && s.blob);
    const allSuccessSelected = successShots.length > 0 && successShots.every((s) => selectedShotIds.includes(s.id));

    const advancedSummaryParts = [
        `${concurrency}路并发`,
        pixelProtected ? "像素保真开" : "保真关",
        ...(styleRefs.length ? [`风格图 ${styleRefs.length} 张`] : []),
        ...(expertMode ? ["专家模式"] : []),
    ];

    const canJumpToStep = (stepKey: EcomStage) => {
        if (busy) return false;
        if (stepKey === "input") return true;
        if (stepKey === "reviewing") return shots.length > 0;
        if (stepKey === "done") return shots.some((s) => s.status === "success" || s.status === "failed");
        return false;
    };

    const jumpToStep = (stepKey: EcomStage) => {
        if (!canJumpToStep(stepKey)) return;
        if (stepKey === "input") {
            setSidebarOpen(true);
            setStage("input");
        } else if (stepKey === "reviewing") {
            setStage("reviewing");
        } else if (stepKey === "done") {
            setStage("done");
        }
    };

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-muted/20">
            {/* 紧凑顶部工作流条：左侧折叠控制 + 中间轻量化步骤胶囊 + 右侧草稿状态 */}
            <div className="shrink-0 border-b border-border/80 bg-card/80 px-3 py-2 backdrop-blur-sm">
                <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <Tooltip title={sidebarOpen ? "收起左侧配置栏，获得更宽看图视野" : "展开左侧配置栏"}>
                            <Button
                                size="small"
                                type="text"
                                icon={sidebarOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                                onClick={() => setSidebarOpen((prev) => !prev)}
                                className="hidden lg:inline-flex"
                            >
                                <span className="text-xs">{sidebarOpen ? "收起配置" : "展开配置"}</span>
                            </Button>
                        </Tooltip>
                        <div className="hidden h-4 w-px bg-border lg:block" />
                        <div className="flex items-center gap-1.5 text-sm font-semibold">
                            <Sparkles className="size-4 text-primary" />
                            <span className="hidden sm:inline">商品套图工作台</span>
                        </div>
                    </div>

                    {/* 轻量可交互 5 步胶囊进度 */}
                    <div className="hide-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
                        {WORKFLOW_STEPS.map((step, idx) => {
                            const activeIdx = STAGE_INDEX[stage];
                            const isCurrent = idx === activeIdx;
                            const isDone = idx < activeIdx;
                            const clickable = canJumpToStep(step.key) && !isCurrent;
                            return (
                                <div key={step.key} className="flex shrink-0 items-center gap-1">
                                    <button
                                        type="button"
                                        disabled={!clickable}
                                        onClick={() => jumpToStep(step.key)}
                                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition ${
                                            isCurrent
                                                ? "bg-primary font-medium text-primary-foreground shadow-xs"
                                                : isDone
                                                  ? "bg-primary/10 text-foreground hover:bg-primary/20"
                                                  : "text-muted-foreground"
                                        } ${clickable ? "cursor-pointer" : "cursor-default"}`}
                                    >
                                        <span
                                            className={`flex size-4 items-center justify-center rounded-full text-[10px] font-semibold ${
                                                isCurrent
                                                    ? "bg-primary-foreground/20 text-primary-foreground"
                                                    : isDone
                                                      ? "bg-primary/20 text-primary"
                                                      : "border border-border text-muted-foreground"
                                            }`}
                                        >
                                            {isDone ? <Check className="size-2.5" /> : idx + 1}
                                        </span>
                                        <span>{step.label}</span>
                                    </button>
                                    {idx < WORKFLOW_STEPS.length - 1 ? <span className="text-border">›</span> : null}
                                </div>
                            );
                        })}
                    </div>

                    {/* 右侧自动保存状态与新建任务 */}
                    <div className="flex shrink-0 items-center gap-2">
                        {draftSavedAt ? (
                            <span className="hidden items-center gap-1 text-[11px] text-muted-foreground xl:inline-flex">
                                <Clock className="size-3" />
                                已本地缓存
                            </span>
                        ) : null}
                        {productImages.length > 0 || shots.length > 0 ? (
                            <Popconfirm
                                title="开启新的空白套图任务？"
                                description="已生成的套图仍可在最近任务记录中找回。"
                                okText="新建"
                                cancelText="取消"
                                disabled={busy}
                                onConfirm={() => void resetEntireWorkspace()}
                            >
                                <Button size="small" type="text" disabled={busy} icon={<RotateCcw className="size-3.5" />}>
                                    <span className="hidden sm:inline">新建任务</span>
                                </Button>
                            </Popconfirm>
                        ) : null}
                    </div>
                </div>
            </div>

            {/* 主工作区：左侧可折叠配置面板 + 右侧自适应预览/规划/结果画廊 */}
            <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
                {/* 左侧商品输入与策划配置面板 */}
                {sidebarOpen ? (
                    <section className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm lg:min-h-0 lg:w-[368px]">
                        {/* 可滚动表单内容区 */}
                        <div className="thin-scrollbar flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-3.5">
                            {/* 1. 商品实拍图 */}
                            <div
                                {...dropProps("product")}
                                className={`rounded-lg border p-3 transition ${
                                    dragTarget === "product"
                                        ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                                        : "border-border/70 bg-muted/20"
                                }`}
                            >
                                <div className="mb-2 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-semibold">产品实拍图</span>
                                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                            {productImages.length}/{MAX_PRODUCT_IMAGES}
                                        </span>
                                    </div>
                                    {productImages.length > 0 && !busy ? (
                                        <button
                                            type="button"
                                            onClick={() => clearImages("product")}
                                            className="text-[11px] text-muted-foreground transition hover:text-destructive"
                                        >
                                            清空
                                        </button>
                                    ) : null}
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

                                {productImages.length === 0 ? (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => productInputRef.current?.click()}
                                        className="flex w-full items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-card/60 px-4 py-4 text-left transition hover:border-primary hover:bg-card disabled:opacity-50"
                                    >
                                        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                                            <Upload className="size-4" />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="text-xs font-medium text-foreground">
                                                {dragTarget === "product" ? "松开鼠标即可上传产品图" : "点击或拖拽上传商品图"}
                                            </div>
                                            <div className="mt-0.5 text-[11px] text-muted-foreground">支持多角度实拍图（最多 {MAX_PRODUCT_IMAGES} 张）</div>
                                        </div>
                                    </button>
                                ) : (
                                    <div className="thin-scrollbar grid max-h-44 grid-cols-4 gap-2 overflow-y-auto pr-0.5">
                                        {productImages.map((img) => (
                                            <div key={img.id} className="group relative aspect-square overflow-hidden rounded-md border border-border bg-card">
                                                <img src={img.url} alt={img.file.name} className="size-full object-contain" />
                                                <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[10px] font-medium text-white">
                                                    {img.handle}
                                                </span>
                                                {!busy ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => removeImage(img.id, "product")}
                                                        className="absolute right-1 top-1 rounded-full bg-black/65 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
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
                                                className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border bg-card/50 text-[11px] text-muted-foreground transition hover:border-primary hover:text-foreground disabled:opacity-50"
                                            >
                                                <Plus className="size-4" />
                                                <span>添加</span>
                                            </button>
                                        ) : null}
                                    </div>
                                )}
                            </div>

                            {/* 2. 套图类型与规划模式 */}
                            <div className="flex flex-col gap-2.5">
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

                                <div className="flex flex-col gap-1.5">
                                    <div className="text-xs font-medium text-muted-foreground">规划方式</div>
                                    <Segmented
                                        block
                                        size="small"
                                        disabled={busy}
                                        value={planMode}
                                        onChange={(val) => setPlanMode(val as PlanMode)}
                                        options={[
                                            { label: "AI 智能", value: "ai" },
                                            { label: `模板 (${ECOM_TEMPLATES.length})`, value: "templates" },
                                            { label: "套图库 (1173)", value: "suite" },
                                        ]}
                                    />

                                    {planMode === "templates" ? (
                                        <Select
                                            mode="multiple"
                                            allowClear
                                            disabled={busy}
                                            placeholder="选择电商模板（每选 1 个生成 1 张）"
                                            value={selectedTemplateIds}
                                            onChange={(vals) => setSelectedTemplateIds(vals.slice(0, 12))}
                                            maxTagCount="responsive"
                                            options={ECOM_TEMPLATES.map((tpl) => ({ value: tpl.id, label: `${tpl.name} (${tpl.defaultSize})` }))}
                                        />
                                    ) : null}

                                    {planMode === "suite" ? (
                                        <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
                                            {selectedSuite ? (
                                                <div className="flex flex-col gap-1.5">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="truncate text-xs font-medium">{selectedSuite.name}</span>
                                                        <Tag className="m-0 shrink-0">{selectedSuiteShotIds.length} 镜</Tag>
                                                    </div>
                                                    <div className="text-[11px] text-muted-foreground">
                                                        {selectedSuite.category.l1} / {selectedSuite.category.l2}
                                                    </div>
                                                    <div className="flex gap-1.5">
                                                        <Button
                                                            size="small"
                                                            className="flex-1"
                                                            icon={<BookOpen className="size-3.5" />}
                                                            disabled={busy}
                                                            onClick={() => setSuiteModalOpen(true)}
                                                        >
                                                            更换或调分镜
                                                        </Button>
                                                        <Button size="small" disabled={busy} onClick={() => navigate("/suites")}>
                                                            逛套图广场
                                                        </Button>
                                                    </div>
                                                </div>
                                            ) : (
                                                <div className="flex flex-col gap-1.5">
                                                    <Button block size="small" icon={<BookOpen className="size-3.5" />} disabled={busy} onClick={() => setSuiteModalOpen(true)}>
                                                        弹窗快选 1,173 套库
                                                    </Button>
                                                    <Button block size="small" type="dashed" disabled={busy} onClick={() => navigate("/suites")}>
                                                        前往套图与模板广场挑选
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {/* 3. 核心参数：平台/张数 + 语言/比例 整齐两列 */}
                            <div className="grid grid-cols-2 gap-2.5">
                                <div className={planMode === "ai" ? "flex flex-col gap-1" : "col-span-2 flex flex-col gap-1"}>
                                    <label className="text-xs font-medium text-muted-foreground">目标平台</label>
                                    <Select
                                        disabled={busy}
                                        value={platform}
                                        onChange={(val) => setPlatform(val as PlatformId)}
                                        options={Object.values(PLATFORM_PLAYBOOKS).map((item) => ({ value: item.id, label: item.name }))}
                                    />
                                </div>
                                {planMode === "ai" ? (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs font-medium text-muted-foreground">生成数量（1~12）</label>
                                        <InputNumber
                                            className="w-full"
                                            disabled={busy}
                                            min={1}
                                            max={12}
                                            value={count}
                                            onChange={(val) => setCount(Math.min(12, Math.max(1, Number(val) || 6)))}
                                        />
                                    </div>
                                ) : null}
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-medium text-muted-foreground">目标语言</label>
                                    <Select disabled={busy} value={copyLanguage} onChange={setCopyLanguage} options={[...LANGUAGE_OPTIONS]} />
                                </div>
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-medium text-muted-foreground">尺寸比例</label>
                                    <Select
                                        disabled={busy}
                                        value={size}
                                        onChange={setSize}
                                        optionLabelProp="shortLabel"
                                        options={RATIO_OPTIONS.map((item) => ({
                                            value: item.value,
                                            label: item.label,
                                            shortLabel: item.shortLabel,
                                        }))}
                                    />
                                </div>
                            </div>

                            {/* 4. 卖点与画面要求 */}
                            <div className="flex flex-col gap-1">
                                <label className="text-xs font-medium text-muted-foreground">
                                    {suiteKind === "main" ? "主图卖点与画面要求" : "详情页叙事与卖点"}
                                </label>
                                <Input.TextArea
                                    disabled={busy}
                                    autoSize={{ minRows: 2, maxRows: 4 }}
                                    value={requirement}
                                    onChange={(e) => setRequirement(e.target.value)}
                                    placeholder="描述核心卖点、背景材质或风格偏好（留空则由 AI 识图自动提炼）"
                                />
                            </div>

                            {/* 5. 可折叠「风格参考与高级设置」（保持首屏清爽不拥挤） */}
                            <div className="overflow-hidden rounded-lg border border-border/80 bg-muted/15">
                                <button
                                    type="button"
                                    onClick={() => setAdvancedOpen((prev) => !prev)}
                                    className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition hover:bg-muted/35"
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 text-xs font-medium">
                                            <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                                            <span>风格参考与高级设置</span>
                                        </div>
                                        {!advancedOpen ? (
                                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">{advancedSummaryParts.join(" · ")}</div>
                                        ) : null}
                                    </div>
                                    {advancedOpen ? (
                                        <ChevronUp className="size-4 shrink-0 text-muted-foreground" />
                                    ) : (
                                        <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                                    )}
                                </button>

                                {advancedOpen ? (
                                    <div className="flex flex-col gap-3 border-t border-border/70 px-3 py-3">
                                        {/* 可选风格参考图 */}
                                        <div
                                            {...dropProps("style")}
                                            className={`rounded-md border p-2 transition ${
                                                dragTarget === "style"
                                                    ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                                                    : "border-dashed border-border/80 bg-card/50"
                                            }`}
                                        >
                                            <div className="mb-1.5 flex items-center justify-between">
                                                <span className="text-[11px] font-medium text-muted-foreground">
                                                    {dragTarget === "style" ? "松开上传风格参考图" : "风格参考图（可选，拖拽上传）"}
                                                </span>
                                                <span className="text-[11px] text-muted-foreground">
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
                                            <div className="thin-scrollbar flex max-h-28 flex-wrap items-center gap-2 overflow-y-auto">
                                                {styleRefs.map((img) => (
                                                    <div key={img.id} className="group relative size-12 shrink-0 overflow-hidden rounded-md border border-border">
                                                        <img src={img.url} alt={img.file.name} className="size-full object-cover" />
                                                        <span className="absolute left-0.5 top-0.5 rounded bg-black/65 px-1 text-[9px] text-white">
                                                            {img.handle}
                                                        </span>
                                                        {!busy ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => removeImage(img.id, "style")}
                                                                className="absolute right-0.5 top-0.5 rounded-full bg-black/65 p-0.5 text-white opacity-0 transition group-hover:opacity-100"
                                                            >
                                                                <X className="size-2.5" />
                                                            </button>
                                                        ) : null}
                                                    </div>
                                                ))}
                                                {styleRefs.length < MAX_STYLE_REFS ? (
                                                    <Button
                                                        size="small"
                                                        icon={<ImagePlus className="size-3.5" />}
                                                        disabled={busy}
                                                        onClick={() => styleRefInputRef.current?.click()}
                                                    >
                                                        添加风格图
                                                    </Button>
                                                ) : null}
                                            </div>
                                        </div>

                                        {/* 同时生图并发数 */}
                                        <div className="flex flex-col gap-1.5">
                                            <div className="flex items-center justify-between text-xs">
                                                <span className="text-muted-foreground">同时生图并发数</span>
                                            </div>
                                            <Segmented
                                                block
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

                                        {/* 开关项 */}
                                        <div className="flex flex-col gap-2 rounded-md border border-border/70 bg-card/60 p-2.5">
                                            <div className="flex items-center justify-between gap-2">
                                                <div>
                                                    <div className="text-xs font-medium">专家模式</div>
                                                    <div className="text-[11px] text-muted-foreground">更深入拆解卖点与商业构图</div>
                                                </div>
                                                <Switch size="small" disabled={busy} checked={expertMode} onChange={setExpertMode} />
                                            </div>
                                            <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                                                <div>
                                                    <div className="text-xs font-medium">商品像素保真</div>
                                                    <div className="text-[11px] text-muted-foreground">强约束商品形态、配色与部件不走样</div>
                                                </div>
                                                <Switch size="small" disabled={busy} checked={pixelProtected} onChange={setPixelProtected} />
                                            </div>
                                        </div>

                                        {/* 模型快速切换 */}
                                        <div className="flex flex-col gap-2 border-t border-border/60 pt-2.5">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-medium text-muted-foreground">模型选择</span>
                                                {isManagedMember ? (
                                                    <span className="text-[11px] text-muted-foreground">由管理员统一配置</span>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => openConfigDialog(false, "channels")}
                                                        className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition hover:text-foreground"
                                                    >
                                                        <Settings2 className="size-3" />
                                                        管理渠道
                                                    </button>
                                                )}
                                            </div>
                                            <div className="flex flex-col gap-1">
                                                <span className="text-[11px] text-muted-foreground">分析 / 策划模型</span>
                                                <Select
                                                    size="small"
                                                    disabled={busy}
                                                    value={activeTextModel || undefined}
                                                    placeholder="选择多模态策划模型"
                                                    options={textModelOptions}
                                                    onChange={(val) => updateConfig("textModel", val)}
                                                />
                                            </div>
                                            <div className="flex flex-col gap-1">
                                                <span className="text-[11px] text-muted-foreground">批量生图模型</span>
                                                <Select
                                                    size="small"
                                                    disabled={busy}
                                                    value={activeImageModel || undefined}
                                                    placeholder="选择生图模型"
                                                    options={imageModelOptions}
                                                    onChange={(val) => updateConfig("imageModel", val)}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </div>

                        {/* Sticky 吸底主操作栏：永远可见，无需滚动找按钮 */}
                        <div className="shrink-0 border-t border-border/80 bg-card/95 px-4 py-3 backdrop-blur-sm">
                            <button
                                type="button"
                                onClick={() => setAdvancedOpen(true)}
                                className="mb-2.5 flex w-full items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground transition hover:bg-muted/70"
                                title="点击在高级设置中切换模型"
                            >
                                <span className="flex min-w-0 items-center gap-1.5 truncate">
                                    <span className={`size-1.5 shrink-0 rounded-full ${textModelReady && imageModelReady ? "bg-emerald-500" : "bg-amber-500"}`} />
                                    <span className="truncate">
                                        策划: <strong className="font-medium text-foreground">{modelOptionName(activeTextModel) || "未配置"}</strong>
                                    </span>
                                    <span className="text-border">|</span>
                                    <span className="truncate">
                                        生图: <strong className="font-medium text-foreground">{modelOptionName(activeImageModel) || "未配置"}</strong>
                                    </span>
                                </span>
                                <Settings2 className="size-3 shrink-0" />
                            </button>

                            {stage === "analyzing" ? (
                                <Button danger size="large" block icon={<Square className="size-4" />} onClick={() => controllerRef.current?.abort()}>
                                    取消分析
                                </Button>
                            ) : (
                                <Button
                                    type="primary"
                                    size="large"
                                    block
                                    icon={<Sparkles className="size-4" />}
                                    disabled={busy}
                                    onClick={() => void startAnalyze()}
                                >
                                    {shots.length ? "重新分析产品并规划" : "分析产品并规划套图"}
                                </Button>
                            )}
                        </div>
                    </section>
                ) : null}

                {/* 右侧规划确认与生成结果主舞台 */}
                <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm">
                    {stage === "input" ? (
                        <div className="thin-scrollbar flex-1 overflow-y-auto px-6 py-8">
                            <div className="mx-auto flex max-w-3xl flex-col gap-6">
                                {/* 引导头 */}
                                <div className="flex flex-col items-start gap-2">
                                    <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs text-muted-foreground">
                                        <Wand2 className="size-3.5 text-foreground" />
                                        <span>全品类商业套图工作台 · 支持一键送入无限画布精修</span>
                                    </div>
                                    <h2 className="text-xl font-semibold tracking-tight">上传商品实拍图，一键生成高转化主图与详情图组</h2>
                                    <p className="text-sm leading-relaxed text-muted-foreground">
                                        先由多模态模型识别商品材质与核心卖点，锁定整套统一视觉风格并生成可编辑分镜；确认后再并发出图，单张或整套可一键送入无限画布二次精修。
                                    </p>
                                </div>

                                {/* 3 步流程卡片 */}
                                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                                    {[
                                        { step: "01", title: "上传真值商品图", desc: "支持多角度实拍图（最多 30 张）与可选风格参考图，自动保留主体结构。" },
                                        { step: "02", title: "锁定风格与分镜", desc: "支持 AI 智能规划、25 种商业模板与 1,173 套内置全品类套图，逐镜可改。" },
                                        { step: "03", title: "并发出图 & 进画布", desc: "支持单张改词重绘、ZIP 批量打包，或一键连线送入无限画布精修细节。" },
                                    ].map((item) => (
                                        <div key={item.step} className="rounded-xl border border-border/70 bg-muted/20 p-4">
                                            <div className="mb-2 inline-flex rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                                                STEP {item.step}
                                            </div>
                                            <div className="text-sm font-medium">{item.title}</div>
                                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
                                        </div>
                                    ))}
                                </div>

                                {/* 快捷入口：一键浏览套图库 + 常用卖点预设 */}
                                <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-muted/15 p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div>
                                            <div className="text-sm font-medium">快速起步</div>
                                            <div className="text-xs text-muted-foreground">点选风格预设自动填入左侧要求，或直接从 1,173 套全品类套图库挑模板</div>
                                        </div>
                                        <Button icon={<BookOpen className="size-4" />} onClick={() => setSuiteModalOpen(true)}>
                                            浏览 1,173 套内置套图
                                        </Button>
                                    </div>
                                    <div className="flex flex-wrap gap-2">
                                        {QUICK_REQUIREMENT_PRESETS.map((preset) => (
                                            <button
                                                key={preset.label}
                                                type="button"
                                                onClick={() => {
                                                    setRequirement(preset.text);
                                                    setSidebarOpen(true);
                                                    message.success(`已填入「${preset.label}」风格要求`);
                                                }}
                                                className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-foreground transition hover:border-primary hover:bg-primary/5"
                                            >
                                                + {preset.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* 最近本地套图任务（一键恢复） */}
                                {historyItems.length > 0 ? (
                                    <div className="flex flex-col gap-2.5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-sm font-medium">最近套图任务（本地缓存）</span>
                                            <span className="text-xs text-muted-foreground">点击即可恢复分镜与已生成成品</span>
                                        </div>
                                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                            {historyItems.map((item) => (
                                                <div
                                                    key={item.id}
                                                    className="group flex items-center gap-3 rounded-xl border border-border/80 bg-card p-2.5 transition hover:border-primary/60"
                                                >
                                                    <div className="size-14 shrink-0 overflow-hidden rounded-lg border border-border bg-muted/30">
                                                        {historyCoverUrls[item.id] ? (
                                                            <img src={historyCoverUrls[item.id]} alt={item.title} className="size-full object-cover" />
                                                        ) : (
                                                            <div className="flex size-full items-center justify-center text-muted-foreground">
                                                                <Sparkles className="size-4" />
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="truncate text-xs font-medium">{item.title}</div>
                                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                                            <span>{item.suiteKind === "main" ? "主图组" : "详情图组"}</span>
                                                            <span>·</span>
                                                            <span>
                                                                已成图 {item.successShots}/{item.totalShots}
                                                            </span>
                                                            <span>·</span>
                                                            <span>{formatRelativeTime(item.updatedAt)}</span>
                                                        </div>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-1">
                                                        <Button size="small" onClick={() => restoreHistoryItem(item)}>
                                                            恢复
                                                        </Button>
                                                        <Tooltip title="删除记录">
                                                            <Button
                                                                size="small"
                                                                type="text"
                                                                danger
                                                                icon={<Trash2 className="size-3.5" />}
                                                                onClick={() => void deleteHistoryItem(item.id)}
                                                            />
                                                        </Tooltip>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    ) : stage === "analyzing" ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
                            <Spin size="large" />
                            <div className="text-center">
                                <div className="text-sm font-medium">正在使用多模态模型深度分析商品特征并编排分镜…</div>
                                <div className="mt-1 text-xs text-muted-foreground">当前策划模型：{modelOptionLabel(aiConfig, activeTextModel)}</div>
                            </div>
                            {streamPreview ? (
                                <pre className="thin-scrollbar max-h-60 w-full max-w-2xl overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-3.5 text-xs text-muted-foreground">
                                    {streamPreview}
                                </pre>
                            ) : null}
                        </div>
                    ) : stage === "reviewing" ? (
                        <>
                            {/* 分镜确认顶栏 */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm font-semibold">确认分镜规划</span>
                                    <Tag color="blue" className="m-0">
                                        共 {shots.length} 张
                                    </Tag>
                                    <span className="hidden text-xs text-muted-foreground md:inline">微调文案与画面描述后再批量出图</span>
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

                            <div className="thin-scrollbar flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-4">
                                {/* 可折叠：商品分析结论 + 全局风格锁定（默认紧凑，把垂直空间留给分镜卡片） */}
                                <div className="rounded-xl border border-border/80 bg-muted/20">
                                    <button
                                        type="button"
                                        onClick={() => setStyleLockExpanded((prev) => !prev)}
                                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-muted/35"
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 text-xs font-semibold">
                                                <Sparkles className="size-3.5 text-primary" />
                                                <span>AI 商品分析 &amp; 全局风格锁定</span>
                                            </div>
                                            {!styleLockExpanded ? (
                                                <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                                                    {campaignStyleLock || productSummary || "点击展开查看商品分析结论与全局统一风格锚点"}
                                                </p>
                                            ) : null}
                                        </div>
                                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                                            {styleLockExpanded ? "收起" : "展开编辑"}
                                            {styleLockExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                                        </span>
                                    </button>

                                    {styleLockExpanded ? (
                                        <div className="flex flex-col gap-3 border-t border-border/70 px-3.5 py-3">
                                            {productSummary ? (
                                                <div className="rounded-lg bg-card/80 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                                                    <span className="font-medium text-foreground">商品识别结论：</span>
                                                    {productSummary}
                                                </div>
                                            ) : null}
                                            <div className="flex flex-col gap-1">
                                                <label className="text-xs font-medium text-muted-foreground">
                                                    全局风格锁定（Campaign Style Lock · 决定整套图色调、材质与光影统一）
                                                </label>
                                                <Input.TextArea
                                                    autoSize={{ minRows: 2, maxRows: 4 }}
                                                    value={campaignStyleLock}
                                                    onChange={(e) => setCampaignStyleLock(e.target.value)}
                                                    placeholder="描述全套统一配色、背景材质、布光方向与字效风格"
                                                />
                                            </div>
                                        </div>
                                    ) : null}
                                </div>

                                {/* 舒展分镜卡片网格（每张头部两行，不再硬塞 5 个控件） */}
                                <div
                                    className={`grid gap-3.5 ${
                                        sidebarOpen ? "grid-cols-1 2xl:grid-cols-2" : "grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3"
                                    }`}
                                >
                                    {shots.map((shot, idx) => {
                                        const roleMeta = SHOT_ROLE_META[shot.shotRole] || SHOT_ROLE_META.DETAIL;
                                        return (
                                            <div
                                                key={shot.id}
                                                className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-muted/15 p-3.5 transition hover:border-border"
                                            >
                                                {/* Row 1: 序号 + 镜头名称 + 删除 */}
                                                <div className="flex items-center gap-2">
                                                    <span className="flex h-6 min-w-7 shrink-0 items-center justify-center rounded-md bg-muted px-1.5 text-xs font-semibold text-muted-foreground">
                                                        #{idx + 1}
                                                    </span>
                                                    <Input
                                                        size="small"
                                                        value={shot.displayName}
                                                        onChange={(e) => updateShot(shot.id, { displayName: e.target.value })}
                                                        placeholder="镜头名称"
                                                        className="font-medium"
                                                    />
                                                    <Tooltip title="删除分镜">
                                                        <Button
                                                            size="small"
                                                            type="text"
                                                            danger
                                                            icon={<Trash2 className="size-3.5" />}
                                                            onClick={() => removeShot(shot.id)}
                                                        />
                                                    </Tooltip>
                                                </div>

                                                {/* Row 2: 角色 + 比例 + 像素保真 */}
                                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-card/70 px-2.5 py-1.5">
                                                    <div className="flex items-center gap-2">
                                                        <Select
                                                            size="small"
                                                            className="w-28"
                                                            value={shot.shotRole}
                                                            onChange={(val) => updateShot(shot.id, { shotRole: val as ShotRole })}
                                                            options={SHOT_ROLES.map((role) => ({ value: role, label: SHOT_ROLE_META[role].label }))}
                                                        />
                                                        <Select
                                                            size="small"
                                                            className="w-24"
                                                            value={shot.size}
                                                            onChange={(val) => updateShot(shot.id, { size: val })}
                                                            options={RATIO_OPTIONS.map((r) => ({ value: r.value, label: r.shortLabel }))}
                                                        />
                                                        <Tag color={roleMeta.color} className="m-0 hidden text-[11px] sm:inline-block">
                                                            {shot.assetType}
                                                        </Tag>
                                                    </div>
                                                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                                                        <span>像素保真</span>
                                                        <Switch
                                                            size="small"
                                                            checked={shot.pixelProtected}
                                                            onChange={(checked) => updateShot(shot.id, { pixelProtected: checked })}
                                                        />
                                                    </label>
                                                </div>

                                                {/* Row 3: 主副标题（清晰双列，去掉占宽的 addonBefore） */}
                                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[11px] text-muted-foreground">画面主标题</span>
                                                        <Input
                                                            size="small"
                                                            value={shot.headline}
                                                            onChange={(e) => updateShot(shot.id, { headline: e.target.value })}
                                                            placeholder="留空则不出主标题"
                                                        />
                                                    </div>
                                                    <div className="flex flex-col gap-1">
                                                        <span className="text-[11px] text-muted-foreground">画面副标题</span>
                                                        <Input
                                                            size="small"
                                                            value={shot.subheadline}
                                                            onChange={(e) => updateShot(shot.id, { subheadline: e.target.value })}
                                                            placeholder="留空则不出副标题"
                                                        />
                                                    </div>
                                                </div>

                                                {/* Row 4: 生图提示词 */}
                                                <div className="flex flex-col gap-1">
                                                    <span className="text-[11px] text-muted-foreground">生图提示词</span>
                                                    <Input.TextArea
                                                        autoSize={{ minRows: 2, maxRows: 5 }}
                                                        value={shot.prompt}
                                                        onChange={(e) => updateShot(shot.id, { prompt: e.target.value })}
                                                        placeholder="最终生图提示词"
                                                        className="text-xs"
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </>
                    ) : (
                        <>
                            {/* 生成结果顶部工具栏：主次分组清晰，避免按钮堆砌 */}
                            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/80 px-4 py-2.5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold">生成结果</span>
                                    <div className="flex items-center gap-1.5 text-xs">
                                        <Tag color="green" className="m-0">
                                            成功 {totals.done}
                                        </Tag>
                                        {totals.running > 0 ? (
                                            <Tag color="processing" className="m-0">
                                                生成中 {totals.running}
                                            </Tag>
                                        ) : null}
                                        {totals.failed > 0 ? (
                                            <Tag color="error" className="m-0">
                                                失败 {totals.failed}
                                            </Tag>
                                        ) : null}
                                        <span className="text-muted-foreground">/ 共 {totals.total} 张</span>
                                    </div>
                                    {stage === "generating" ? (
                                        <Button size="small" danger icon={<Square className="size-3.5" />} onClick={() => controllerRef.current?.abort()}>
                                            停止生成
                                        </Button>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                    <Checkbox
                                        checked={allSuccessSelected}
                                        indeterminate={selectedShotIds.length > 0 && !allSuccessSelected}
                                        disabled={!successShots.length}
                                        onChange={(e) => setSelectedShotIds(e.target.checked ? successShots.map((s) => s.id) : [])}
                                    >
                                        <span className="text-xs">全选</span>
                                    </Checkbox>

                                    <div className="mx-1 hidden h-4 w-px bg-border sm:block" />

                                    <Button size="small" icon={<ArrowLeft className="size-3.5" />} disabled={busy} onClick={() => setStage("reviewing")}>
                                        调整规划
                                    </Button>

                                    {totals.failed > 0 ? (
                                        <Button size="small" icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={() => void retryFailed()}>
                                            重试失败 ({totals.failed})
                                        </Button>
                                    ) : null}

                                    <Button size="small" icon={<Download className="size-3.5" />} disabled={!successShots.length} onClick={() => void downloadZip()}>
                                        下载 ZIP
                                    </Button>

                                    <Button
                                        size="small"
                                        type="primary"
                                        icon={<Maximize2 className="size-3.5" />}
                                        disabled={!successShots.length || busy}
                                        onClick={() => setCanvasModalOpen(true)}
                                    >
                                        整套进画布
                                    </Button>

                                    <Popconfirm
                                        title="清空当前生成结果？"
                                        description="将保留左侧已上传的商品图与配置参数。"
                                        okText="清空"
                                        cancelText="取消"
                                        disabled={busy}
                                        onConfirm={clearResultsOnly}
                                    >
                                        <Tooltip title="清空结果">
                                            <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={busy} />
                                        </Tooltip>
                                    </Popconfirm>
                                </div>
                            </div>

                            {stage === "generating" ? (
                                <div className="border-b border-border/70 px-4 py-2">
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
                                        <div
                                            className={`grid gap-4 ${
                                                sidebarOpen
                                                    ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
                                                    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
                                            }`}
                                        >
                                            {shots.map((shot, idx) => {
                                                const roleMeta = SHOT_ROLE_META[shot.shotRole] || SHOT_ROLE_META.DETAIL;
                                                const checked = selectedShotIds.includes(shot.id);
                                                const errorInfo = shot.status === "failed" ? formatShotError(shot.error) : null;
                                                return (
                                                    <div
                                                        key={shot.id}
                                                        className="group flex flex-col overflow-hidden rounded-xl border border-border/80 bg-muted/15 transition hover:border-primary/40"
                                                    >
                                                        {/* 卡片头 */}
                                                        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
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
                                                                <span className="truncate text-xs font-medium" title={shot.displayName}>
                                                                    {idx + 1}. {shot.displayName}
                                                                </span>
                                                            </div>
                                                            <Tag color={roleMeta.color} className="m-0 shrink-0 text-[11px]">
                                                                {roleMeta.label}
                                                            </Tag>
                                                        </div>

                                                        {/* 预览区 */}
                                                        <div className="relative flex aspect-square items-center justify-center bg-muted/25">
                                                            {shot.status === "success" && shot.url ? (
                                                                <>
                                                                    <Image
                                                                        src={shot.url}
                                                                        alt={shot.displayName}
                                                                        className="max-h-full max-w-full object-contain"
                                                                        rootClassName="flex size-full items-center justify-center"
                                                                    />
                                                                    {shot.width && shot.height ? (
                                                                        <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                                                                            {shot.width}×{shot.height} · {shot.size}
                                                                        </span>
                                                                    ) : null}
                                                                    {retouchingShots[shot.id] ? (
                                                                        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/55 text-xs font-medium text-white backdrop-blur-xs">
                                                                            <Spin />
                                                                            <span>正在「{retouchingShots[shot.id]}」…</span>
                                                                        </div>
                                                                    ) : null}
                                                                </>
                                                            ) : shot.status === "running" ? (
                                                                <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                                                                    <Spin />
                                                                    <span>正在生成…</span>
                                                                </div>
                                                            ) : shot.status === "failed" ? (
                                                                <div className="flex flex-col items-center gap-2.5 px-4 text-center">
                                                                    <div className="flex size-9 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                                                                        <AlertCircle className="size-4" />
                                                                    </div>
                                                                    <div className="text-xs font-medium text-destructive">{errorInfo?.summary}</div>
                                                                    {errorInfo?.detail ? (
                                                                        <Popover
                                                                            title="原始报错详情"
                                                                            trigger="click"
                                                                            content={
                                                                                <pre className="max-h-48 max-w-sm overflow-auto whitespace-pre-wrap break-all text-[11px] text-muted-foreground">
                                                                                    {errorInfo.detail}
                                                                                </pre>
                                                                            }
                                                                        >
                                                                            <button
                                                                                type="button"
                                                                                className="text-[11px] text-muted-foreground underline hover:text-foreground"
                                                                            >
                                                                                查看原始报错
                                                                            </button>
                                                                        </Popover>
                                                                    ) : null}
                                                                    <div className="flex items-center gap-1.5">
                                                                        <Button
                                                                            size="small"
                                                                            icon={<RefreshCw className="size-3.5" />}
                                                                            disabled={busy}
                                                                            onClick={() => void regenerateOne(shot)}
                                                                        >
                                                                            重试
                                                                        </Button>
                                                                        <Button
                                                                            size="small"
                                                                            icon={<Pencil className="size-3.5" />}
                                                                            disabled={busy}
                                                                            onClick={() => setEditingShotId(shot.id)}
                                                                        >
                                                                            改词
                                                                        </Button>
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <span className="text-xs text-muted-foreground">排队等待生成…</span>
                                                            )}
                                                        </div>

                                                        {/* 卡片底栏：进画布 + 一键修图 + 改词重绘 + 原词重绘 + 下载 */}
                                                        <div className="flex items-center justify-between gap-1.5 border-t border-border/70 bg-card/60 px-2.5 py-2">
                                                            <div className="flex items-center gap-1.5">
                                                                <Button
                                                                    size="small"
                                                                    type="primary"
                                                                    icon={<Maximize2 className="size-3.5" />}
                                                                    loading={placingShotId === shot.id}
                                                                    disabled={shot.status !== "success" || !shot.blob || Boolean(placingShotId) || Boolean(retouchingShots[shot.id])}
                                                                    onClick={() => void editSingleInCanvas(shot)}
                                                                >
                                                                    进画布
                                                                </Button>
                                                                <Dropdown
                                                                    trigger={["click"]}
                                                                    disabled={busy || shot.status !== "success" || !shot.blob || Boolean(retouchingShots[shot.id])}
                                                                    menu={{
                                                                        items: QUICK_RETOUCH_PRESETS.map((preset) => ({
                                                                            key: preset.id,
                                                                            label: (
                                                                                <div className="max-w-[220px] py-0.5">
                                                                                    <div className="text-xs font-semibold text-foreground">{preset.label}</div>
                                                                                    <div className="text-[11px] leading-4 text-muted-foreground">{preset.shortDesc}</div>
                                                                                </div>
                                                                            ),
                                                                            onClick: () => void handleQuickRetouchShot(shot, preset),
                                                                        })),
                                                                    }}
                                                                >
                                                                    <Button
                                                                        size="small"
                                                                        icon={<Wand2 className="size-3.5" />}
                                                                        loading={Boolean(retouchingShots[shot.id])}
                                                                        disabled={busy || shot.status !== "success" || !shot.blob}
                                                                    >
                                                                        一键修图
                                                                    </Button>
                                                                </Dropdown>
                                                            </div>
                                                            <div className="flex items-center gap-0.5">
                                                                <Tooltip title="编辑文案/提示词并重绘">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Pencil className="size-3.5" />}
                                                                        disabled={busy || Boolean(retouchingShots[shot.id])}
                                                                        onClick={() => setEditingShotId(shot.id)}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="按原词重新生成">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<RefreshCw className="size-3.5" />}
                                                                        disabled={busy || Boolean(retouchingShots[shot.id])}
                                                                        onClick={() => void regenerateOne(shot)}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="收藏到我的资产">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<FolderPlus className="size-3.5" />}
                                                                        disabled={shot.status !== "success" || !shot.blob || Boolean(retouchingShots[shot.id])}
                                                                        onClick={() => void saveShotToAssets(shot)}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="下载此张">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Download className="size-3.5" />}
                                                                        disabled={shot.status !== "success" || !shot.blob || Boolean(retouchingShots[shot.id])}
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
                    setSidebarOpen(true);
                }}
            />

            <ShotEditModal
                shot={editingShot}
                busy={busy}
                onClose={() => setEditingShotId(null)}
                onSave={handleSaveEditedShot}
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
                    <div className="text-xs text-muted-foreground">
                        将原商品图与已选中的成品图按分组排布到目标画布（每张图保留各自生成提示词，进入画布可直接二次修改）。
                    </div>
                    <Select
                        value={canvasTarget}
                        onChange={setCanvasTarget}
                        options={[
                            { value: "new", label: "新建画布项目" },
                            ...projects.map((project) => ({ value: project.id, label: `追加到：${project.title || "未命名画布"}` })),
                        ]}
                    />
                </div>
            </Modal>
        </div>
    );
}
