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
    Tag,
    Tooltip,
} from "antd";
import {
    AlertCircle,
    Camera,
    Check,
    CheckCircle2,
    Clock,
    Copy,
    Download,
    FolderPlus,
    Heart,
    ImagePlus,
    Maximize2,
    PanelLeftClose,
    PanelLeftOpen,
    Pencil,
    Play,
    RefreshCw,
    RotateCcw,
    Settings2,
    Sparkles,
    Square,
    Trash2,
    Upload,
    Wand2,
    X,
} from "lucide-react";
import { nanoid } from "nanoid";
import { saveAs } from "file-saver";

import { useCopyText } from "@/hooks/use-copy-text";
import { runWithConcurrency } from "@/lib/batch/batch-queue";
import { dedupeFileNames, padNumber, sanitizeFileName } from "@/lib/batch/sku-mapping";
import { QUICK_RETOUCH_PRESETS, type QuickRetouchPreset } from "@/lib/quick-retouch";
import { cn } from "@/lib/utils";
import {
    adaptWeddingPromptForPlatform,
    buildBuiltinWeddingFrames,
    computeDiversityReport,
    generateWeddingFrameImage,
    planWeddingFramesWithAI,
    retouchWeddingFrameImage,
    type PlannedWeddingFrame,
    type WeddingPlanMode,
    type WeddingPromptPlatform,
    type WeddingRefImage,
    type WeddingSubjectMode,
} from "@/lib/wedding/planner";
import {
    getWeddingStyle,
    recommendWeddingStyles,
    WEDDING_RATIO_OPTIONS,
    WEDDING_STYLES,
    type WeddingStyle,
    type WeddingStyleId,
} from "@/lib/wedding/styles";
import { createZip } from "@/lib/zip";
import { formatRelativeTime, formatShotError } from "@/pages/ecom/utils";
import { placeSingleWeddingFrameOnCanvas, placeWeddingSetOnCanvas } from "@/pages/wedding/canvas-bridge";
import {
    clearWeddingDraft,
    hydrateWeddingPayload,
    loadWeddingDraft,
    loadWeddingHistory,
    removeWeddingHistory,
    saveWeddingDraft,
    saveWeddingHistorySnapshot,
    type WeddingHistoryItem,
    type WeddingStage,
    type WeddingWorkspaceState,
} from "@/pages/wedding/storage";
import { uploadImage } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { modelOptionLabel, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";

const PROMPT_PLATFORMS: Array<{ value: WeddingPromptPlatform; label: string }> = [
    { value: "builtin", label: "站内直出（中文）" },
    { value: "nano-banana", label: "Nano Banana" },
    { value: "jimeng", label: "即梦 AI" },
    { value: "doubao", label: "豆包" },
    { value: "openai", label: "OpenAI / ChatGPT" },
    { value: "midjourney", label: "Midjourney" },
];

export default function WeddingStudioPage() {
    const navigate = useNavigate();
    const location = useLocation();
    const { message } = App.useApp();
    const copyText = useCopyText();

    const aiConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const projects = useCanvasStore((state) => state.projects);
    const addAsset = useAssetStore((state) => state.addAsset);

    const [stage, setStage] = useState<WeddingStage>("browse");
    const [styleId, setStyleId] = useState<WeddingStyleId>("korean-minimal-airy");
    const [subjectMode, setSubjectMode] = useState<WeddingSubjectMode>("couple");
    const [planMode, setPlanMode] = useState<WeddingPlanMode>("builtin");
    const [size, setSize] = useState<string>("3:4");
    const [count, setCount] = useState<number>(9);
    const [concurrency, setConcurrency] = useState<number>(2);
    const [customNotes, setCustomNotes] = useState<string>("");
    const [brief, setBrief] = useState<string>("");
    const [refs, setRefs] = useState<WeddingRefImage[]>([]);
    const [frames, setFrames] = useState<PlannedWeddingFrame[]>([]);
    const [selectedFrameIds, setSelectedFrameIds] = useState<string[]>([]);

    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [planning, setPlanning] = useState(false);
    const [planStreamText, setPlanStreamText] = useState("");
    const [promptPlatform, setPromptPlatform] = useState<WeddingPromptPlatform>("builtin");
    const [editingFrame, setEditingFrame] = useState<PlannedWeddingFrame | null>(null);
    const [editPromptDraft, setEditPromptDraft] = useState("");
    const [editBeatDraft, setEditBeatDraft] = useState("");
    const [retouchingFrames, setRetouchingFrames] = useState<Record<string, string>>({});
    const [placingFrameId, setPlacingFrameId] = useState<string | null>(null);
    const [canvasModalOpen, setCanvasModalOpen] = useState(false);
    const [canvasTarget, setCanvasTarget] = useState<string>("new");
    const [placingSet, setPlacingSet] = useState(false);
    const [previewStyle, setPreviewStyle] = useState<WeddingStyle | null>(null);

    // 推荐风格小助手弹窗
    const [recommendOpen, setRecommendOpen] = useState(false);
    const [recSetting, setRecSetting] = useState<"indoor" | "outdoor" | "story" | "pet" | "any">("any");
    const [recMood, setRecMood] = useState<"natural" | "minimal" | "cinematic" | "vintage" | "playful" | "any">("any");
    const [recHasPet, setRecHasPet] = useState(false);

    // 历史与草稿
    const [historyItems, setHistoryItems] = useState<WeddingHistoryItem[]>([]);
    const [historyCovers, setHistoryCovers] = useState<Record<string, string>>({});
    const [dragRole, setDragRole] = useState<"personA" | "personB" | "pet" | null>(null);

    const personAInputRef = useRef<HTMLInputElement>(null);
    const personBInputRef = useRef<HTMLInputElement>(null);
    const petInputRef = useRef<HTMLInputElement>(null);
    const controllerRef = useRef<AbortController | null>(null);
    const hydratedRef = useRef(false);
    const latestStateRef = useRef<WeddingWorkspaceState | null>(null);

    const busy = planning || stage === "generating";
    const activeStyle = useMemo(() => getWeddingStyle(styleId), [styleId]);
    const activeRefs = useMemo(
        () => refs.filter((r) => (subjectMode === "solo" ? r.role !== "personB" : true)),
        [refs, subjectMode],
    );
    const personARef = refs.find((r) => r.role === "personA");
    const personBRef = refs.find((r) => r.role === "personB");
    const petRef = refs.find((r) => r.role === "pet");

    const currentWorkspace: WeddingWorkspaceState = useMemo(
        () => ({
            stage,
            styleId,
            subjectMode,
            planMode,
            size,
            count,
            concurrency,
            customNotes,
            brief,
            refs,
            frames,
            selectedFrameIds,
        }),
        [stage, styleId, subjectMode, planMode, size, count, concurrency, customNotes, brief, refs, frames, selectedFrameIds],
    );
    latestStateRef.current = currentWorkspace;

    const revokeUrls = (ws: Pick<WeddingWorkspaceState, "refs" | "frames"> | null) => {
        if (!ws) return;
        ws.refs.forEach((r) => URL.revokeObjectURL(r.url));
        ws.frames.forEach((f) => {
            if (f.url) URL.revokeObjectURL(f.url);
        });
    };

    const applyWorkspace = (next: WeddingWorkspaceState) => {
        revokeUrls(latestStateRef.current);
        setStage(next.stage);
        setStyleId(next.styleId);
        setSubjectMode(next.subjectMode);
        setPlanMode(next.planMode);
        setSize(next.size);
        setCount(next.count);
        setConcurrency(next.concurrency);
        setCustomNotes(next.customNotes);
        setBrief(next.brief);
        setRefs(next.refs);
        setFrames(next.frames);
        setSelectedFrameIds(next.selectedFrameIds);
    };

    useEffect(() => {
        let cancelled = false;
        Promise.all([loadWeddingDraft(), loadWeddingHistory()])
            .then(([draft, history]) => {
                if (cancelled) {
                    if (draft) revokeUrls(draft.state);
                    return;
                }
                const prefill = location.state as {
                    openHistoryId?: string;
                    prefillNotes?: string;
                    prefillSize?: string;
                    prefillFiles?: File[];
                } | null;

                let restoredFromHistory = false;
                if (prefill?.openHistoryId) {
                    const target = history.find((item) => item.id === prefill.openHistoryId);
                    if (target) {
                        if (draft) revokeUrls(draft.state);
                        applyWorkspace(hydrateWeddingPayload(target.payload));
                        restoredFromHistory = true;
                        message.success(`已恢复历史套图「${target.title}」`);
                    }
                }
                if (!restoredFromHistory && draft) {
                    applyWorkspace(draft.state);
                }
                if (prefill?.prefillNotes) {
                    setCustomNotes(prefill.prefillNotes);
                }
                if (prefill?.prefillSize && WEDDING_RATIO_OPTIONS.some((opt) => opt.value === prefill.prefillSize)) {
                    setSize(prefill.prefillSize);
                }
                if (prefill?.prefillFiles?.length) {
                    const roles: Array<"personA" | "personB" | "pet"> = ["personA", "personB", "pet"];
                    prefill.prefillFiles.slice(0, 3).forEach((file, idx) => {
                        setPortraitRef(roles[idx], file);
                    });
                    if (prefill.prefillFiles.length === 1) {
                        setSubjectMode("solo");
                    } else {
                        setSubjectMode("couple");
                    }
                    setSidebarOpen(true);
                    message.success(`已带入 ${Math.min(3, prefill.prefillFiles.length)} 张参考照，选择风格即可开始拍摄`);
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
            revokeUrls(latestStateRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const urls: Record<string, string> = {};
        historyItems.forEach((item) => {
            if (item.coverBlob) urls[item.id] = URL.createObjectURL(item.coverBlob);
        });
        setHistoryCovers(urls);
        return () => {
            Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
        };
    }, [historyItems]);

    useEffect(() => {
        if (!hydratedRef.current) return;
        const timer = window.setTimeout(() => {
            void saveWeddingDraft(currentWorkspace).catch(() => undefined);
        }, 450);
        return () => window.clearTimeout(timer);
    }, [currentWorkspace]);

    const setPortraitRef = (role: "personA" | "personB" | "pet", file?: File | null) => {
        if (!file) return;
        if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
            message.warning("请上传 PNG / JPG / WebP 格式图片");
            return;
        }
        const label = role === "personA" ? "人物 A（新娘/主角一）" : role === "personB" ? "人物 B（新郎/主角二）" : "家庭宠物";
        setRefs((prev) => {
            const old = prev.find((item) => item.role === role);
            if (old) URL.revokeObjectURL(old.url);
            const nextItem: WeddingRefImage = {
                id: nanoid(),
                role,
                label,
                file,
                url: URL.createObjectURL(file),
            };
            const order: Record<"personA" | "personB" | "pet", number> = { personA: 0, personB: 1, pet: 2 };
            return [...prev.filter((item) => item.role !== role), nextItem].sort((a, b) => order[a.role] - order[b.role]);
        });
    };

    const removePortraitRef = (role: "personA" | "personB" | "pet") => {
        setRefs((prev) => {
            const target = prev.find((item) => item.role === role);
            if (target) URL.revokeObjectURL(target.url);
            return prev.filter((item) => item.role !== role);
        });
    };

    const handleSlotDrop = (role: "personA" | "personB" | "pet") => (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setDragRole(null);
        const file = e.dataTransfer.files?.[0];
        if (file) setPortraitRef(role, file);
    };

    const ensureModelReady = (capability: "text" | "image") => {
        const targetModel = capability === "text" ? aiConfig.textModel || aiConfig.model : aiConfig.imageModel || aiConfig.model;
        if (!targetModel || !isAiConfigReady(aiConfig, targetModel)) {
            message.warning(capability === "text" ? "请先在设置或管理后台配置文本模型" : "请先在设置或管理后台配置生图模型");
            openConfigDialog(false);
            return false;
        }
        return true;
    };

    const handleSelectStyle = (style: WeddingStyle, autoPlan = false) => {
        setStyleId(style.id);
        setSize(style.recommendedRatio);
        if (autoPlan) {
            void startPlanning(style.id, style.recommendedRatio);
        } else {
            message.success(`已选择「${style.name}」`);
        }
    };

    const startPlanning = async (overrideStyleId?: WeddingStyleId, overrideSize?: string) => {
        const useStyleId = overrideStyleId || styleId;
        const useSize = overrideSize || size;
        const useStyle = getWeddingStyle(useStyleId);

        if (planMode === "builtin") {
            frames.forEach((f) => {
                if (f.url) URL.revokeObjectURL(f.url);
            });
            const planned = buildBuiltinWeddingFrames({
                styleId: useStyleId,
                subjectMode,
                count,
                size: useSize,
                hasPersonA: Boolean(personARef),
                hasPersonB: Boolean(personBRef),
                hasPet: Boolean(petRef),
                customNotes,
            });
            setBrief(`${useStyle.name} · ${useStyle.tagline}（已按导演多样性规范生成 ${planned.length} 镜独立分镜）`);
            setFrames(planned);
            setSelectedFrameIds(planned.map((f) => f.id));
            setStage("reviewing");
            message.success(`已生成「${useStyle.name}」${planned.length} 镜导演分镜表`);
            return;
        }

        if (!ensureModelReady("text")) return;
        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        setPlanning(true);
        setPlanStreamText("");
        try {
            const res = await planWeddingFramesWithAI(
                {
                    aiConfig,
                    styleId: useStyleId,
                    subjectMode,
                    count,
                    size: useSize,
                    refs: activeRefs,
                    customNotes,
                },
                (text) => setPlanStreamText(text),
                controller.signal,
            );
            frames.forEach((f) => {
                if (f.url) URL.revokeObjectURL(f.url);
            });
            setBrief(res.brief);
            setFrames(res.frames);
            setSelectedFrameIds(res.frames.map((f) => f.id));
            setStage("reviewing");
            message.success(`AI 导演已为你定制 ${res.frames.length} 镜婚纱分镜`);
        } catch (error) {
            if (!controller.signal.aborted) {
                message.error(error instanceof Error ? error.message : "AI 导演策划失败，可切换为「内置大师剧本」秒出");
            }
        } finally {
            setPlanning(false);
        }
    };

    const updateFrame = (id: string, patch: Partial<PlannedWeddingFrame>) => {
        setFrames((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    };

    const executeFrames = async (targetFrames: PlannedWeddingFrame[]) => {
        if (!targetFrames.length) return;
        if (!activeRefs.length) {
            message.warning("请先在左侧上传至少 1 张清晰正面人像参考照，再开始生图");
            setSidebarOpen(true);
            return;
        }
        if (!ensureModelReady("image")) return;

        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        const targetIds = new Set(targetFrames.map((f) => f.id));

        setFrames((prev) =>
            prev.map((f) => (targetIds.has(f.id) ? { ...f, status: "pending", error: undefined } : f)),
        );
        setStage("generating");

        await runWithConcurrency(
            targetFrames,
            concurrency,
            async (frame) => {
                if (controller.signal.aborted) return;
                updateFrame(frame.id, { status: "running", error: undefined });
                try {
                    const result = await generateWeddingFrameImage(
                        frame,
                        { aiConfig, refs: activeRefs },
                        controller.signal,
                    );
                    if (frame.url) URL.revokeObjectURL(frame.url);
                    updateFrame(frame.id, {
                        status: "success",
                        blob: result.blob,
                        url: result.url,
                        width: result.width,
                        height: result.height,
                        error: undefined,
                    });
                } catch (error) {
                    const errText = controller.signal.aborted ? "已取消" : error instanceof Error ? error.message : "生成失败";
                    updateFrame(frame.id, { status: "failed", error: errText });
                }
            },
            controller.signal,
        );

        setStage("done");
        window.setTimeout(() => {
            if (!latestStateRef.current) return;
            const title = `${getWeddingStyle(latestStateRef.current.styleId).name} · 婚纱照`;
            void saveWeddingHistorySnapshot({ ...latestStateRef.current, stage: "done" }, title)
                .then(() => loadWeddingHistory())
                .then((items) => setHistoryItems(items))
                .catch(() => undefined);
        }, 120);
    };

    const handleShootRepresentativeFirst = () => {
        const selected = frames.filter((f) => selectedFrameIds.includes(f.id));
        const first = selected[0] || frames[0];
        if (!first) return;
        void executeFrames([first]);
    };

    const handleShootAllSelected = () => {
        const selected = frames.filter((f) => selectedFrameIds.includes(f.id));
        if (!selected.length) {
            message.warning("请至少勾选 1 个分镜");
            return;
        }
        void executeFrames(selected);
    };

    const handleShootRemaining = () => {
        const remaining = frames.filter((f) => selectedFrameIds.includes(f.id) && f.status !== "success");
        if (!remaining.length) {
            message.info("已选分镜均已生成完毕");
            return;
        }
        void executeFrames(remaining);
    };

    const handleQuickRetouchFrame = async (frame: PlannedWeddingFrame, preset: QuickRetouchPreset) => {
        if (busy || !frame.blob || retouchingFrames[frame.id]) return;
        if (!ensureModelReady("image")) return;

        setRetouchingFrames((prev) => ({ ...prev, [frame.id]: preset.label }));
        try {
            const result = await retouchWeddingFrameImage(frame, preset.prompt, {
                aiConfig,
                refs: activeRefs,
                preferredResolution: preset.preferredResolution,
            });
            if (frame.url) URL.revokeObjectURL(frame.url);
            updateFrame(frame.id, {
                status: "success",
                blob: result.blob,
                url: result.url,
                width: result.width,
                height: result.height,
                error: undefined,
            });
            message.success(`「${frame.storyBeat}」已完成「${preset.label}」`);
            window.setTimeout(() => {
                if (!latestStateRef.current) return;
                void saveWeddingHistorySnapshot(
                    { ...latestStateRef.current, stage: "done" },
                    `${getWeddingStyle(latestStateRef.current.styleId).name} · 婚纱照`,
                )
                    .then(() => loadWeddingHistory())
                    .then((items) => setHistoryItems(items))
                    .catch(() => undefined);
            }, 120);
        } catch (error) {
            message.error(`「${frame.storyBeat}」修图失败：${error instanceof Error ? error.message : "请重试"}`);
        } finally {
            setRetouchingFrames((prev) => {
                const next = { ...prev };
                delete next[frame.id];
                return next;
            });
        }
    };

    const saveFrameToAssets = async (frame: PlannedWeddingFrame) => {
        if (!frame.blob) return;
        try {
            const uploaded = await uploadImage(frame.blob);
            addAsset({
                kind: "image",
                title: `${activeStyle.name} · ${frame.storyBeat}`,
                coverUrl: uploaded.url,
                tags: ["AI 婚纱照", activeStyle.name, frame.shotSizeLabel],
                source: "AI 婚纱照",
                note: frame.action,
                data: {
                    dataUrl: uploaded.url,
                    storageKey: uploaded.storageKey,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                },
                metadata: { source: "wedding", styleId, prompt: frame.prompt },
            });
            message.success(`「${frame.storyBeat}」已收藏到我的资产`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "收藏失败");
        }
    };

    const downloadOneFrame = (frame: PlannedWeddingFrame) => {
        if (!frame.blob) return;
        const ext = frame.blob.type === "image/jpeg" ? "jpg" : "png";
        const name = `${padNumber(frame.index + 1, 2)}_${sanitizeFileName(activeStyle.name)}_${sanitizeFileName(frame.storyBeat)}.${ext}`;
        saveAs(frame.blob, name);
    };

    const downloadAllZip = async () => {
        const succeeded = frames.filter((f) => f.status === "success" && f.blob);
        if (!succeeded.length) return;
        const rawNames = succeeded.map((f) => {
            const ext = f.blob!.type === "image/jpeg" ? "jpg" : "png";
            return `${padNumber(f.index + 1, 2)}_${sanitizeFileName(f.storyBeat)}.${ext}`;
        });
        const uniqueNames = dedupeFileNames(rawNames);
        const zipFiles = succeeded.map((f, i) => ({
            name: uniqueNames[i],
            data: f.blob!,
        }));
        const zipBlob = await createZip(zipFiles);
        saveAs(zipBlob, `${sanitizeFileName(activeStyle.name)}_婚纱照_${succeeded.length}张.zip`);
    };

    const editSingleInCanvas = async (frame: PlannedWeddingFrame) => {
        if (!frame.blob || placingFrameId) return;
        setPlacingFrameId(frame.id);
        try {
            const projectId = await placeSingleWeddingFrameOnCanvas({
                frame,
                refs: activeRefs,
                model: aiConfig.imageModel || aiConfig.model,
                targetProjectId: "new",
                projectTitle: `${activeStyle.name}婚纱照`,
            });
            message.success("已送入无限画布，可继续精修");
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "送入画布失败");
        } finally {
            setPlacingFrameId(null);
        }
    };

    const placeAllInCanvas = async () => {
        setPlacingSet(true);
        try {
            const projectId = await placeWeddingSetOnCanvas({
                frames,
                refs: activeRefs,
                model: aiConfig.imageModel || aiConfig.model,
                targetProjectId: canvasTarget,
                projectTitle: `${activeStyle.name} · 婚纱套照`,
            });
            setCanvasModalOpen(false);
            message.success("整套婚纱照已成组送入无限画布");
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "送入画布失败");
        } finally {
            setPlacingSet(false);
        }
    };

    const resetWorkspace = () => {
        controllerRef.current?.abort();
        revokeUrls(latestStateRef.current);
        setRefs([]);
        setFrames([]);
        setSelectedFrameIds([]);
        setBrief("");
        setCustomNotes("");
        setStage("browse");
        void clearWeddingDraft().catch(() => undefined);
        message.success("已重置拍摄工作台");
    };

    const selectedFrames = useMemo(() => frames.filter((f) => selectedFrameIds.includes(f.id)), [frames, selectedFrameIds]);
    const diversity = useMemo(() => computeDiversityReport(selectedFrames), [selectedFrames]);
    const successCount = frames.filter((f) => f.status === "success").length;
    const finishedCount = frames.filter((f) => f.status === "success" || f.status === "failed").length;
    const remainingSelectedCount = selectedFrames.filter((f) => f.status !== "success").length;
    const recommendedList = useMemo(
        () => recommendWeddingStyles({ setting: recSetting, mood: recMood, hasPet: recHasPet }),
        [recSetting, recMood, recHasPet],
    );

    const imageModelLabel = aiConfig.imageModel || aiConfig.model ? modelOptionLabel(aiConfig, aiConfig.imageModel || aiConfig.model) : "未配置生图模型";

    return (
        <div className="flex h-full flex-col overflow-hidden bg-background text-foreground">
            {/* 顶部精简导航与三步阶段条 */}
            <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/80 px-4 py-2.5 backdrop-blur-md">
                <div className="flex items-center gap-2.5">
                    <Tooltip title={sidebarOpen ? "收起左侧拍摄台" : "展开左侧拍摄台"}>
                        <Button
                            size="small"
                            type="text"
                            icon={sidebarOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                            onClick={() => setSidebarOpen((prev) => !prev)}
                        />
                    </Tooltip>
                    <div className="flex items-center gap-2">
                        <Heart className="size-4 text-foreground" />
                        <span className="text-sm font-semibold tracking-tight">AI 婚纱照</span>
                    </div>

                    <div className="hidden items-center gap-1 rounded-full border border-border bg-secondary/50 p-0.5 text-xs md:flex">
                        {[
                            { key: "browse", label: "1. 选风格样片", enabled: true },
                            { key: "reviewing", label: `2. 导演分镜 (${frames.length})`, enabled: frames.length > 0 },
                            { key: "done", label: `3. 成片相册 (${successCount})`, enabled: successCount > 0 || stage === "generating" },
                        ].map((step) => {
                            const active =
                                step.key === stage || (step.key === "done" && (stage === "generating" || stage === "done"));
                            return (
                                <button
                                    key={step.key}
                                    type="button"
                                    disabled={!step.enabled || busy}
                                    onClick={() => setStage(step.key as WeddingStage)}
                                    className={cn(
                                        "cursor-pointer rounded-full px-3 py-1 font-medium transition disabled:cursor-not-allowed disabled:opacity-40",
                                        active ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                                    )}
                                >
                                    {step.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    <Button size="small" icon={<Sparkles className="size-3.5" />} onClick={() => setRecommendOpen(true)}>
                        帮我推荐风格
                    </Button>

                    <Popover
                        trigger="click"
                        placement="bottomRight"
                        title={`最近婚纱拍摄记录 (${historyItems.length})`}
                        content={
                            <div className="w-72 space-y-2">
                                {historyItems.length === 0 ? (
                                    <div className="py-6 text-center text-xs text-muted-foreground">暂无本地拍摄记录</div>
                                ) : (
                                    historyItems.map((item) => (
                                        <div
                                            key={item.id}
                                            className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-2 transition hover:border-foreground/30"
                                        >
                                            <div className="size-11 shrink-0 overflow-hidden rounded-lg bg-secondary">
                                                {historyCovers[item.id] ? (
                                                    <img src={historyCovers[item.id]} alt="" className="size-full object-cover" />
                                                ) : null}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    applyWorkspace(hydrateWeddingPayload(item.payload));
                                                    message.success(`已恢复「${item.title}」`);
                                                }}
                                                className="min-w-0 flex-1 cursor-pointer text-left"
                                            >
                                                <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                                                <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                                                    <span>
                                                        {item.successFrames}/{item.totalFrames} 张
                                                    </span>
                                                    <span>·</span>
                                                    <span>{formatRelativeTime(item.updatedAt)}</span>
                                                </div>
                                            </button>
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                icon={<Trash2 className="size-3.5" />}
                                                onClick={() => {
                                                    void removeWeddingHistory(item.id)
                                                        .then(() => loadWeddingHistory())
                                                        .then(setHistoryItems);
                                                }}
                                            />
                                        </div>
                                    ))
                                )}
                            </div>
                        }
                    >
                        <Button size="small" icon={<Clock className="size-3.5" />}>
                            历史 ({historyItems.length})
                        </Button>
                    </Popover>

                    <Popconfirm title="清空当前人像、分镜和成片，重新开始拍摄？" okText="确认重置" cancelText="取消" onConfirm={resetWorkspace}>
                        <Button size="small" icon={<RotateCcw className="size-3.5" />} disabled={busy}>
                            新拍摄
                        </Button>
                    </Popconfirm>
                </div>
            </header>

            {/* 主体左右布局 */}
            <main className="flex min-h-0 flex-1 gap-3 overflow-hidden p-3">
                {/* 左侧可折叠配置栏 */}
                {sidebarOpen ? (
                    <aside className="flex w-full shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm lg:w-[350px]">
                        <div className="thin-scrollbar flex-1 space-y-4 overflow-y-auto p-4">
                            {/* 1. 主体与人像参考照 */}
                            <div className="space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold text-foreground">1. 上传人物/宠物参考照</span>
                                    <Segmented
                                        size="small"
                                        disabled={busy}
                                        value={subjectMode}
                                        onChange={(val) => setSubjectMode(val as WeddingSubjectMode)}
                                        options={[
                                            { label: "双人婚纱", value: "couple" },
                                            { label: "单人写真", value: "solo" },
                                        ]}
                                    />
                                </div>

                                <div className={cn("grid gap-2", subjectMode === "couple" ? "grid-cols-2" : "grid-cols-1")}>
                                    <PortraitSlot
                                        title={subjectMode === "couple" ? "人物 A（新娘）" : "主角正脸照"}
                                        hint="正面清晰近照"
                                        refImage={personARef}
                                        dragActive={dragRole === "personA"}
                                        disabled={busy}
                                        onPick={() => personAInputRef.current?.click()}
                                        onRemove={() => removePortraitRef("personA")}
                                        onDragOver={(e) => {
                                            e.preventDefault();
                                            setDragRole("personA");
                                        }}
                                        onDragLeave={() => setDragRole(null)}
                                        onDrop={handleSlotDrop("personA")}
                                    />
                                    {subjectMode === "couple" ? (
                                        <PortraitSlot
                                            title="人物 B（新郎）"
                                            hint="正面清晰近照"
                                            refImage={personBRef}
                                            dragActive={dragRole === "personB"}
                                            disabled={busy}
                                            onPick={() => personBInputRef.current?.click()}
                                            onRemove={() => removePortraitRef("personB")}
                                            onDragOver={(e) => {
                                                e.preventDefault();
                                                setDragRole("personB");
                                            }}
                                            onDragLeave={() => setDragRole(null)}
                                            onDrop={handleSlotDrop("personB")}
                                        />
                                    ) : null}
                                </div>

                                {/* 可选宠物槽位 */}
                                <div
                                    onDragOver={(e) => {
                                        e.preventDefault();
                                        setDragRole("pet");
                                    }}
                                    onDragLeave={() => setDragRole(null)}
                                    onDrop={handleSlotDrop("pet")}
                                    className={cn(
                                        "flex items-center justify-between gap-2.5 rounded-xl border border-dashed p-2.5 transition",
                                        dragRole === "pet"
                                            ? "border-foreground bg-accent"
                                            : styleId === "pet-family-wedding"
                                              ? "border-foreground/40 bg-secondary/50"
                                              : "border-border bg-secondary/25",
                                    )}
                                >
                                    {petRef ? (
                                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                            <img src={petRef.url} alt="" className="size-11 shrink-0 rounded-lg object-cover" />
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-xs font-medium text-foreground">已添加毛孩子参考照</div>
                                                <div className="truncate text-[11px] text-muted-foreground">{petRef.file.name}</div>
                                            </div>
                                            <Button size="small" type="text" danger icon={<X className="size-3.5" />} disabled={busy} onClick={() => removePortraitRef("pet")} />
                                        </div>
                                    ) : (
                                        <>
                                            <div className="min-w-0">
                                                <div className="text-xs font-medium text-foreground">
                                                    宠物参考照{styleId === "pet-family-wedding" ? "（建议上传）" : "（选填）"}
                                                </div>
                                                <div className="text-[11px] text-muted-foreground">保留毛孩子品种与毛色花纹</div>
                                            </div>
                                            <Button size="small" icon={<Upload className="size-3" />} disabled={busy} onClick={() => petInputRef.current?.click()}>
                                                上传
                                            </Button>
                                        </>
                                    )}
                                </div>

                                <p className="text-[11px] leading-4 text-muted-foreground">
                                    仅作真实身份保真参考（不瘦脸、不假面磨皮）；还原度取决于所选模型能力与参考图清晰度。
                                </p>
                            </div>

                            {/* 2. 已选风格概览 */}
                            <div className="space-y-2 border-t border-border pt-3.5">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold text-foreground">2. 当前婚纱风格</span>
                                    <button
                                        type="button"
                                        onClick={() => setStage("browse")}
                                        className="cursor-pointer text-xs text-muted-foreground transition hover:text-foreground"
                                    >
                                        切换 9 大风格
                                    </button>
                                </div>
                                <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/40 p-2.5">
                                    <img
                                        src={activeStyle.previewUrl}
                                        alt={activeStyle.name}
                                        className="size-14 shrink-0 rounded-lg object-cover"
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-semibold text-foreground">{activeStyle.name}</div>
                                        <div className="line-clamp-1 text-[11px] text-muted-foreground">{activeStyle.tagline}</div>
                                        <div className="mt-1.5 flex items-center gap-1">
                                            {activeStyle.palette.map((c) => (
                                                <span
                                                    key={c.hex}
                                                    title={`${c.name} ${c.hex}`}
                                                    className="size-3 rounded-full border border-black/15 dark:border-white/20"
                                                    style={{ backgroundColor: c.hex }}
                                                />
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* 3. 拍摄与策划参数 */}
                            <div className="space-y-3 border-t border-border pt-3.5">
                                <div className="space-y-1.5">
                                    <span className="text-xs font-semibold text-foreground">3. 导演分镜策划方式</span>
                                    <Segmented
                                        block
                                        size="small"
                                        disabled={busy}
                                        value={planMode}
                                        onChange={(val) => setPlanMode(val as WeddingPlanMode)}
                                        options={[
                                            { label: "内置大师剧本（秒出）", value: "builtin" },
                                            { label: "AI 导演定制", value: "ai" },
                                        ]}
                                    />
                                </div>

                                <div className="grid grid-cols-2 gap-2.5">
                                    <div className="col-span-2 flex flex-col gap-1">
                                        <label className="text-xs text-muted-foreground">画幅比例</label>
                                        <Select
                                            disabled={busy}
                                            value={size}
                                            onChange={setSize}
                                            options={[...WEDDING_RATIO_OPTIONS]}
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs text-muted-foreground">分镜张数（6~9 推荐）</label>
                                        <InputNumber
                                            className="w-full"
                                            disabled={busy}
                                            min={1}
                                            max={9}
                                            value={count}
                                            onChange={(val) => setCount(Math.min(9, Math.max(1, Number(val) || 9)))}
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <label className="text-xs text-muted-foreground">并发出图路数</label>
                                        <Select
                                            disabled={busy}
                                            value={concurrency}
                                            onChange={setConcurrency}
                                            options={[
                                                { value: 1, label: "1 路（稳妥）" },
                                                { value: 2, label: "2 路（推荐）" },
                                                { value: 3, label: "3 路（快速）" },
                                            ]}
                                        />
                                    </div>
                                </div>

                                <div className="flex flex-col gap-1">
                                    <label className="text-xs text-muted-foreground">补充定制要求（可选）</label>
                                    <Input.TextArea
                                        rows={2}
                                        disabled={busy}
                                        value={customNotes}
                                        onChange={(e) => setCustomNotes(e.target.value)}
                                        placeholder="如：保留男方黑框眼镜、想加一套中式秀禾服、海边傍晚光线..."
                                    />
                                </div>
                            </div>
                        </div>

                        {/* 左侧吸底主操作区 */}
                        <div className="shrink-0 space-y-2 border-t border-border bg-card/95 p-3.5">
                            <Button
                                type="primary"
                                size="large"
                                block
                                icon={<Camera className="size-4" />}
                                loading={planning}
                                disabled={stage === "generating"}
                                onClick={() => void startPlanning()}
                            >
                                {frames.length > 0 ? "重新生成导演分镜表" : `生成「${activeStyle.name}」分镜`}
                            </Button>

                            <button
                                type="button"
                                onClick={() => openConfigDialog(false)}
                                className="flex w-full cursor-pointer items-center justify-between rounded-lg bg-secondary/55 px-2.5 py-1.5 text-[11px] text-muted-foreground transition hover:bg-accent hover:text-foreground"
                            >
                                <span className="truncate">生图模型：{imageModelLabel}</span>
                                <Settings2 className="size-3.5 shrink-0" />
                            </button>
                        </div>
                    </aside>
                ) : null}

                {/* 右侧主舞台 */}
                <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
                    {planning ? (
                        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
                            <Spin size="large" />
                            <div className="space-y-1">
                                <div className="text-base font-semibold text-foreground">AI 导演正在为你策划「{activeStyle.name}」分镜剧本…</div>
                                <div className="text-xs text-muted-foreground">正在严格校验景别、动作、表情与构图多样性，杜绝重复站姿</div>
                            </div>
                            {planStreamText ? (
                                <pre className="thin-scrollbar max-h-44 w-full max-w-xl overflow-auto rounded-xl border border-border bg-secondary/50 p-3 text-left font-mono text-[11px] text-muted-foreground whitespace-pre-wrap">
                                    {planStreamText.slice(-600)}
                                </pre>
                            ) : null}
                            <Button onClick={() => controllerRef.current?.abort()}>取消策划</Button>
                        </div>
                    ) : stage === "browse" ? (
                        /* 阶段 1：9 大风格实拍样片墙 */
                        <div className="thin-scrollbar flex-1 overflow-y-auto p-5 sm:p-6">
                            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
                                <div className="space-y-1">
                                    <h1 className="text-xl font-semibold tracking-tight text-foreground">9 大精选婚纱摄影风格</h1>
                                    <p className="text-xs text-muted-foreground">
                                        每套风格均内置 9 镜防重复导演剧本与多平台提示词适配。点选心仪风格，上传正面参考照即可先试拍 1 张再出整套。
                                    </p>
                                </div>
                                <Button type="primary" icon={<Play className="size-3.5" />} onClick={() => void startPlanning()}>
                                    用当前「{activeStyle.name}」生成分镜
                                </Button>
                            </div>

                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                                {WEDDING_STYLES.map((style) => {
                                    const selected = style.id === styleId;
                                    return (
                                        <article
                                            key={style.id}
                                            className={cn(
                                                "apple-card group flex flex-col overflow-hidden rounded-2xl border bg-background transition",
                                                selected ? "border-foreground ring-1 ring-foreground/25" : "border-border hover:border-foreground/30",
                                            )}
                                        >
                                            <div className="relative aspect-square w-full overflow-hidden bg-secondary">
                                                <img
                                                    src={style.previewUrl}
                                                    alt={style.name}
                                                    loading="lazy"
                                                    onClick={() => setPreviewStyle(style)}
                                                    className="size-full cursor-pointer object-cover transition duration-500 group-hover:scale-[1.03]"
                                                />
                                                <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/55 to-transparent p-3">
                                                    <span className="rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-md">
                                                        {style.frames.length} 镜剧本
                                                    </span>
                                                    {selected ? (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-black">
                                                            <Check className="size-3" />
                                                            已选
                                                        </span>
                                                    ) : null}
                                                </div>
                                            </div>

                                            <div className="flex flex-1 flex-col gap-2.5 p-4">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <h2 className="truncate text-[15px] font-semibold text-foreground">{style.name}</h2>
                                                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{style.tagline}</p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-1 pt-1">
                                                        {style.palette.map((c) => (
                                                            <span
                                                                key={c.hex}
                                                                title={`${c.name} ${c.hex}`}
                                                                className="size-3 rounded-full border border-black/15 dark:border-white/20"
                                                                style={{ backgroundColor: c.hex }}
                                                            />
                                                        ))}
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap gap-1">
                                                    {style.moodTags.map((tag) => (
                                                        <span key={tag} className="rounded-md bg-secondary/80 px-2 py-0.5 text-[11px] text-muted-foreground">
                                                            {tag}
                                                        </span>
                                                    ))}
                                                </div>

                                                <div className="mt-auto flex items-center gap-2 pt-1.5">
                                                    <Button size="small" className="flex-1" onClick={() => setPreviewStyle(style)}>
                                                        样片详情
                                                    </Button>
                                                    <Button
                                                        size="small"
                                                        type={selected ? "primary" : "default"}
                                                        className="flex-1"
                                                        onClick={() => handleSelectStyle(style, true)}
                                                    >
                                                        选用并出分镜
                                                    </Button>
                                                </div>
                                            </div>
                                        </article>
                                    );
                                })}
                            </div>
                        </div>
                    ) : stage === "reviewing" ? (
                        /* 阶段 2：导演分镜确认、多样性自检与多平台词导出 */
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/30 px-5 py-3.5">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-semibold text-foreground">{activeStyle.name} · 导演分镜表</span>
                                        {diversity.passed ? (
                                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                                <CheckCircle2 className="size-3" />
                                                防重复多样性校验通过
                                            </span>
                                        ) : (
                                            <Tooltip title={diversity.warnings.join("；")}>
                                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                                    <AlertCircle className="size-3" />
                                                    建议优化构图分布（悬停查看）
                                                </span>
                                            </Tooltip>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                        <span>大景 {diversity.wideCount}</span>
                                        <span>·</span>
                                        <span>中景 {diversity.mediumCount}</span>
                                        <span>·</span>
                                        <span>特写 {diversity.closeupCount}</span>
                                        <span>·</span>
                                        <span>细节 {diversity.detailCount}</span>
                                        <span>·</span>
                                        <span>动态抓拍 {diversity.movingCount}</span>
                                        <span>·</span>
                                        <span>直视镜头 {diversity.directGazeCount}/2</span>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                        size="small"
                                        className="w-36"
                                        value={promptPlatform}
                                        onChange={(val) => setPromptPlatform(val as WeddingPromptPlatform)}
                                        options={PROMPT_PLATFORMS}
                                    />
                                    <Button
                                        size="small"
                                        icon={<Copy className="size-3.5" />}
                                        onClick={() => {
                                            const text = selectedFrames
                                                .map(
                                                    (f, i) =>
                                                        `### 第 ${i + 1} 镜：${f.storyBeat}（${f.shotSizeLabel}）\n${adaptWeddingPromptForPlatform(f, activeStyle, promptPlatform)}`,
                                                )
                                                .join("\n\n");
                                            copyText(text, `已复制 ${selectedFrames.length} 镜提示词`);
                                        }}
                                    >
                                        复制全部词
                                    </Button>
                                    <Button icon={<Camera className="size-3.5" />} onClick={handleShootRepresentativeFirst}>
                                        先试拍 1 张代表照
                                    </Button>
                                    <Button type="primary" icon={<Sparkles className="size-3.5" />} onClick={handleShootAllSelected}>
                                        生成已选 {selectedFrames.length} 张
                                    </Button>
                                </div>
                            </div>

                            <div className="thin-scrollbar flex-1 overflow-y-auto p-5">
                                {brief ? (
                                    <div className="mb-4 rounded-xl border border-border bg-secondary/35 px-4 py-2.5 text-xs leading-5 text-muted-foreground">
                                        {brief}
                                    </div>
                                ) : null}

                                <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2">
                                    {frames.map((frame, idx) => {
                                        const checked = selectedFrameIds.includes(frame.id);
                                        const adaptedPrompt = adaptWeddingPromptForPlatform(frame, activeStyle, promptPlatform);
                                        return (
                                            <div
                                                key={frame.id}
                                                className={cn(
                                                    "flex flex-col gap-2.5 rounded-2xl border p-4 transition",
                                                    checked ? "border-foreground/30 bg-background" : "border-border/60 bg-secondary/20 opacity-60",
                                                )}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="flex min-w-0 items-center gap-2">
                                                        <Checkbox
                                                            checked={checked}
                                                            onChange={(e) =>
                                                                setSelectedFrameIds((prev) =>
                                                                    e.target.checked
                                                                        ? [...prev, frame.id]
                                                                        : prev.filter((id) => id !== frame.id),
                                                                )
                                                            }
                                                        />
                                                        <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-secondary font-mono text-[11px] font-semibold">
                                                            {padNumber(idx + 1, 2)}
                                                        </span>
                                                        <span className="truncate text-sm font-semibold text-foreground">{frame.storyBeat}</span>
                                                    </div>
                                                    <div className="flex shrink-0 flex-wrap gap-1">
                                                        <Tag className="m-0 text-[11px]">{frame.shotSizeLabel}</Tag>
                                                        {frame.isMoving ? <Tag color="blue" className="m-0 text-[11px]">动态</Tag> : null}
                                                        {frame.directCameraGaze ? <Tag color="gold" className="m-0 text-[11px]">看镜头</Tag> : null}
                                                    </div>
                                                </div>

                                                <div className="grid gap-1 text-xs leading-5 text-muted-foreground">
                                                    <div>
                                                        <strong className="text-foreground/85">动作：</strong>
                                                        {frame.action}
                                                    </div>
                                                    <div>
                                                        <strong className="text-foreground/85">情绪：</strong>
                                                        {frame.expression}
                                                    </div>
                                                    <div>
                                                        <strong className="text-foreground/85">场景与机位：</strong>
                                                        {frame.location} · {frame.camera}
                                                    </div>
                                                </div>

                                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2.5">
                                                    <div className="flex items-center gap-1.5">
                                                        <Button
                                                            size="small"
                                                            icon={<Pencil className="size-3" />}
                                                            onClick={() => {
                                                                setEditingFrame(frame);
                                                                setEditBeatDraft(frame.storyBeat);
                                                                setEditPromptDraft(frame.prompt);
                                                            }}
                                                        >
                                                            编辑提示词
                                                        </Button>
                                                        <Button
                                                            size="small"
                                                            icon={<Copy className="size-3" />}
                                                            onClick={() => copyText(adaptedPrompt, `已复制第 ${idx + 1} 镜提示词`)}
                                                        >
                                                            复制此镜词
                                                        </Button>
                                                    </div>
                                                    <Button
                                                        size="small"
                                                        type="primary"
                                                        icon={<Camera className="size-3" />}
                                                        onClick={() => void executeFrames([frame])}
                                                    >
                                                        单拍此张
                                                    </Button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    ) : (
                        /* 阶段 3：婚纱成片相册与精修 */
                        <div className="flex min-h-0 flex-1 flex-col">
                            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/30 px-5 py-3.5">
                                <div className="flex flex-wrap items-center gap-3">
                                    <span className="text-sm font-semibold text-foreground">
                                        {activeStyle.name} · 成片相册（{successCount}/{frames.length}）
                                    </span>
                                    {stage === "generating" ? (
                                        <div className="flex items-center gap-2">
                                            <Progress
                                                percent={Math.round((finishedCount / Math.max(1, frames.length)) * 100)}
                                                size="small"
                                                className="!mb-0 w-32"
                                            />
                                            <Button size="small" danger icon={<Square className="size-3" />} onClick={() => controllerRef.current?.abort()}>
                                                停止
                                            </Button>
                                        </div>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    <Button size="small" disabled={busy} onClick={() => setStage("reviewing")}>
                                        返回分镜表
                                    </Button>
                                    {remainingSelectedCount > 0 ? (
                                        <Button size="small" type="primary" icon={<Sparkles className="size-3.5" />} disabled={busy} onClick={handleShootRemaining}>
                                            继续出剩余 {remainingSelectedCount} 张
                                        </Button>
                                    ) : null}
                                    <Button
                                        size="small"
                                        icon={<Maximize2 className="size-3.5" />}
                                        disabled={successCount === 0 || busy}
                                        onClick={() => setCanvasModalOpen(true)}
                                    >
                                        整套进画布
                                    </Button>
                                    <Button
                                        size="small"
                                        icon={<Download className="size-3.5" />}
                                        disabled={successCount === 0 || busy}
                                        onClick={() => void downloadAllZip()}
                                    >
                                        打包 ZIP
                                    </Button>
                                </div>
                            </div>

                            <div className="thin-scrollbar flex-1 overflow-y-auto p-5">
                                {frames.length === 0 ? (
                                    <Empty description="暂无婚纱分镜" className="py-20" />
                                ) : (
                                    <Image.PreviewGroup>
                                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                                            {frames.map((frame, idx) => {
                                                const errorInfo = frame.error ? formatShotError(frame.error) : null;
                                                return (
                                                    <div
                                                        key={frame.id}
                                                        className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-background transition hover:border-foreground/25"
                                                    >
                                                        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
                                                            <span className="truncate text-xs font-medium text-foreground">
                                                                {idx + 1}. {frame.storyBeat}
                                                            </span>
                                                            <Tag className="m-0 shrink-0 text-[11px]">{frame.shotSizeLabel}</Tag>
                                                        </div>

                                                        <div className="relative flex aspect-[3/4] items-center justify-center bg-secondary/40">
                                                            {frame.status === "success" && frame.url ? (
                                                                <>
                                                                    <Image
                                                                        src={frame.url}
                                                                        alt={frame.storyBeat}
                                                                        className="max-h-full max-w-full object-contain"
                                                                        rootClassName="flex size-full items-center justify-center"
                                                                    />
                                                                    {frame.width && frame.height ? (
                                                                        <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                                                                            {frame.width}×{frame.height}
                                                                        </span>
                                                                    ) : null}
                                                                    {retouchingFrames[frame.id] ? (
                                                                        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/55 text-xs font-medium text-white backdrop-blur-xs">
                                                                            <Spin />
                                                                            <span>正在「{retouchingFrames[frame.id]}」…</span>
                                                                        </div>
                                                                    ) : null}
                                                                </>
                                                            ) : frame.status === "running" ? (
                                                                <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                                                                    <Spin />
                                                                    <span>正在拍摄本帧…</span>
                                                                </div>
                                                            ) : frame.status === "failed" ? (
                                                                <div className="flex flex-col items-center gap-2.5 px-4 text-center">
                                                                    <AlertCircle className="size-5 text-red-500" />
                                                                    <div className="text-xs font-medium text-red-500">{errorInfo?.summary}</div>
                                                                    <Button size="small" icon={<RefreshCw className="size-3" />} disabled={busy} onClick={() => void executeFrames([frame])}>
                                                                        重试此张
                                                                    </Button>
                                                                </div>
                                                            ) : (
                                                                <div className="flex flex-col items-center gap-2.5 px-4 text-center">
                                                                    <span className="text-xs text-muted-foreground">待拍摄（可单张试拍或批量出全套）</span>
                                                                    <Button size="small" icon={<Camera className="size-3" />} disabled={busy} onClick={() => void executeFrames([frame])}>
                                                                        立即拍此张
                                                                    </Button>
                                                                </div>
                                                            )}
                                                        </div>

                                                        <div className="flex items-center justify-between gap-1.5 border-t border-border/70 bg-card/60 px-2.5 py-2">
                                                            <div className="flex items-center gap-1.5">
                                                                <Button
                                                                    size="small"
                                                                    type="primary"
                                                                    icon={<Maximize2 className="size-3.5" />}
                                                                    loading={placingFrameId === frame.id}
                                                                    disabled={frame.status !== "success" || !frame.blob || Boolean(retouchingFrames[frame.id])}
                                                                    onClick={() => void editSingleInCanvas(frame)}
                                                                >
                                                                    进画布
                                                                </Button>
                                                                <Dropdown
                                                                    trigger={["click"]}
                                                                    disabled={busy || frame.status !== "success" || !frame.blob || Boolean(retouchingFrames[frame.id])}
                                                                    menu={{
                                                                        items: QUICK_RETOUCH_PRESETS.map((preset) => ({
                                                                            key: preset.id,
                                                                            label: (
                                                                                <div className="max-w-[220px] py-0.5">
                                                                                    <div className="text-xs font-semibold text-foreground">{preset.label}</div>
                                                                                    <div className="text-[11px] leading-4 text-muted-foreground">{preset.shortDesc}</div>
                                                                                </div>
                                                                            ),
                                                                            onClick: () => void handleQuickRetouchFrame(frame, preset),
                                                                        })),
                                                                    }}
                                                                >
                                                                    <Button
                                                                        size="small"
                                                                        icon={<Wand2 className="size-3.5" />}
                                                                        loading={Boolean(retouchingFrames[frame.id])}
                                                                        disabled={busy || frame.status !== "success" || !frame.blob}
                                                                    >
                                                                        一键修图
                                                                    </Button>
                                                                </Dropdown>
                                                            </div>
                                                            <div className="flex items-center gap-0.5">
                                                                <Tooltip title="编辑提示词并重拍">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Pencil className="size-3.5" />}
                                                                        disabled={busy || Boolean(retouchingFrames[frame.id])}
                                                                        onClick={() => {
                                                                            setEditingFrame(frame);
                                                                            setEditBeatDraft(frame.storyBeat);
                                                                            setEditPromptDraft(frame.prompt);
                                                                        }}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="按原词重拍">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<RefreshCw className="size-3.5" />}
                                                                        disabled={busy || Boolean(retouchingFrames[frame.id])}
                                                                        onClick={() => void executeFrames([frame])}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="收藏到我的资产">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<FolderPlus className="size-3.5" />}
                                                                        disabled={frame.status !== "success" || !frame.blob || Boolean(retouchingFrames[frame.id])}
                                                                        onClick={() => void saveFrameToAssets(frame)}
                                                                    />
                                                                </Tooltip>
                                                                <Tooltip title="下载原图">
                                                                    <Button
                                                                        size="small"
                                                                        type="text"
                                                                        icon={<Download className="size-3.5" />}
                                                                        disabled={frame.status !== "success" || !frame.blob}
                                                                        onClick={() => downloadOneFrame(frame)}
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
                        </div>
                    )}
                </section>
            </main>

            {/* 隐藏文件输入框 */}
            <input
                ref={personAInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    setPortraitRef("personA", e.target.files?.[0]);
                    e.target.value = "";
                }}
            />
            <input
                ref={personBInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    setPortraitRef("personB", e.target.files?.[0]);
                    e.target.value = "";
                }}
            />
            <input
                ref={petInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                    setPortraitRef("pet", e.target.files?.[0]);
                    e.target.value = "";
                }}
            />

            {/* 风格样片详情弹窗 */}
            <Modal
                title={previewStyle ? `${previewStyle.name}（${previewStyle.enName}）` : ""}
                open={Boolean(previewStyle)}
                onCancel={() => setPreviewStyle(null)}
                width={760}
                footer={
                    previewStyle ? (
                        <div className="flex justify-end gap-2">
                            <Button onClick={() => setPreviewStyle(null)}>关闭</Button>
                            <Button
                                type="primary"
                                icon={<Sparkles className="size-4" />}
                                onClick={() => {
                                    const s = previewStyle;
                                    setPreviewStyle(null);
                                    handleSelectStyle(s, true);
                                }}
                            >
                                选用此风格并生成分镜
                            </Button>
                        </div>
                    ) : null
                }
            >
                {previewStyle ? (
                    <div className="grid gap-5 pt-2 md:grid-cols-[280px_1fr]">
                        <Image src={previewStyle.previewUrl} alt={previewStyle.name} className="rounded-xl object-cover" />
                        <div className="space-y-3 text-xs leading-6 text-muted-foreground">
                            <div>
                                <strong className="text-foreground">氛围基调：</strong>
                                {previewStyle.mood}
                            </div>
                            <div>
                                <strong className="text-foreground">典型场景：</strong>
                                {previewStyle.setting}
                            </div>
                            <div>
                                <strong className="text-foreground">光线特点：</strong>
                                {previewStyle.light}
                            </div>
                            <div>
                                <strong className="text-foreground">推荐服装：</strong>
                                {previewStyle.wardrobe}
                            </div>
                            <div>
                                <strong className="text-foreground">镜头语言：</strong>
                                {previewStyle.cameraLanguage}
                            </div>
                            <div>
                                <strong className="text-foreground">风格避坑：</strong>
                                {previewStyle.avoid}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                {previewStyle.palette.map((c) => (
                                    <span key={c.hex} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/50 px-2.5 py-0.5 text-[11px]">
                                        <span className="size-3 rounded-full border border-black/15" style={{ backgroundColor: c.hex }} />
                                        <span className="text-foreground">{c.name}</span>
                                        <span className="font-mono text-muted-foreground">{c.hex}</span>
                                    </span>
                                ))}
                            </div>
                        </div>
                    </div>
                ) : null}
            </Modal>

            {/* 帮我推荐风格弹窗 */}
            <Modal
                title="3 秒帮你推荐最适合的婚纱风格"
                open={recommendOpen}
                onCancel={() => setRecommendOpen(false)}
                footer={null}
                width={580}
            >
                <div className="space-y-4 pt-2">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground">偏好拍摄场景</span>
                            <Select
                                className="w-full"
                                value={recSetting}
                                onChange={setRecSetting}
                                options={[
                                    { value: "any", label: "不限场景" },
                                    { value: "indoor", label: "室内棚拍 / 温馨居家" },
                                    { value: "outdoor", label: "自然外景（海边/花园/雪山/公路）" },
                                    { value: "story", label: "校园回忆到婚礼故事线" },
                                    { value: "pet", label: "带宠物毛孩子拍全家福" },
                                ]}
                            />
                        </div>
                        <div className="space-y-1">
                            <span className="text-xs text-muted-foreground">偏好情绪与质感</span>
                            <Select
                                className="w-full"
                                value={recMood}
                                onChange={setRecMood}
                                options={[
                                    { value: "any", label: "不限风格" },
                                    { value: "minimal", label: "极简高级清透" },
                                    { value: "natural", label: "松弛自然纪实" },
                                    { value: "cinematic", label: "浓郁电影浪漫感" },
                                    { value: "vintage", label: "复古法式 / 怀旧故事" },
                                    { value: "playful", label: "自由好玩旅行感" },
                                ]}
                            />
                        </div>
                    </div>

                    <Checkbox checked={recHasPet} onChange={(e) => setRecHasPet(e.target.checked)}>
                        我们家里有毛孩子，想让宠物一起出镜
                    </Checkbox>

                    <div className="space-y-2 border-t border-border pt-3">
                        <div className="text-xs font-semibold text-foreground">为你精选的 3 套推荐风格：</div>
                        <div className="grid gap-2.5">
                            {recommendedList.map((s) => (
                                <div key={s.id} className="flex items-center gap-3 rounded-xl border border-border bg-secondary/35 p-2.5">
                                    <img src={s.previewUrl} alt={s.name} className="size-14 shrink-0 rounded-lg object-cover" />
                                    <div className="min-w-0 flex-1">
                                        <div className="text-sm font-semibold text-foreground">{s.name}</div>
                                        <div className="line-clamp-1 text-xs text-muted-foreground">{s.tagline}</div>
                                    </div>
                                    <Button
                                        size="small"
                                        type="primary"
                                        onClick={() => {
                                            setRecommendOpen(false);
                                            handleSelectStyle(s, true);
                                        }}
                                    >
                                        就选这套
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </Modal>

            {/* 单镜编辑提示词弹窗 */}
            <Modal
                title={editingFrame ? `编辑第 ${editingFrame.index + 1} 镜分镜提示词` : "编辑分镜"}
                open={Boolean(editingFrame)}
                onCancel={() => setEditingFrame(null)}
                width={640}
                footer={
                    editingFrame ? (
                        <div className="flex justify-end gap-2">
                            <Button onClick={() => setEditingFrame(null)}>取消</Button>
                            <Button
                                onClick={() => {
                                    updateFrame(editingFrame.id, { storyBeat: editBeatDraft.trim() || editingFrame.storyBeat, prompt: editPromptDraft.trim() });
                                    setEditingFrame(null);
                                    message.success("已保存修改");
                                }}
                            >
                                仅保存
                            </Button>
                            <Button
                                type="primary"
                                onClick={() => {
                                    const updated: PlannedWeddingFrame = {
                                        ...editingFrame,
                                        storyBeat: editBeatDraft.trim() || editingFrame.storyBeat,
                                        prompt: editPromptDraft.trim(),
                                    };
                                    updateFrame(editingFrame.id, { storyBeat: updated.storyBeat, prompt: updated.prompt });
                                    setEditingFrame(null);
                                    void executeFrames([updated]);
                                }}
                            >
                                保存并立即重拍此张
                            </Button>
                        </div>
                    ) : null
                }
            >
                <div className="space-y-3 pt-2">
                    <div className="space-y-1">
                        <label className="text-xs font-medium text-muted-foreground">故事节点标题</label>
                        <Input value={editBeatDraft} onChange={(e) => setEditBeatDraft(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <label className="text-xs font-medium text-muted-foreground">本帧完整生图提示词</label>
                        <Input.TextArea rows={8} value={editPromptDraft} onChange={(e) => setEditPromptDraft(e.target.value)} />
                    </div>
                </div>
            </Modal>

            {/* 整套放入无限画布弹窗 */}
            <Modal
                title="整套婚纱照放入无限画布"
                open={canvasModalOpen}
                onCancel={() => setCanvasModalOpen(false)}
                onOk={() => void placeAllInCanvas()}
                confirmLoading={placingSet}
                okText="确认送入画布"
                cancelText="取消"
            >
                <div className="space-y-2.5 py-2">
                    <div className="text-xs text-muted-foreground">
                        将左侧人物参考照 + 全部已生成婚纱成片自动打组排布并连线，方便在无限画布里继续微调、扩图或做视频。
                    </div>
                    <Select
                        className="w-full"
                        value={canvasTarget}
                        onChange={setCanvasTarget}
                        options={[
                            { value: "new", label: "新建专属婚纱画布项目" },
                            ...projects.map((p) => ({ value: p.id, label: p.title || "未命名画布" })),
                        ]}
                    />
                </div>
            </Modal>
        </div>
    );
}

function PortraitSlot({
    title,
    hint,
    refImage,
    dragActive,
    disabled,
    onPick,
    onRemove,
    onDragOver,
    onDragLeave,
    onDrop,
}: {
    title: string;
    hint: string;
    refImage?: WeddingRefImage;
    dragActive: boolean;
    disabled: boolean;
    onPick: () => void;
    onRemove: () => void;
    onDragOver: (e: DragEvent<HTMLDivElement>) => void;
    onDragLeave: () => void;
    onDrop: (e: DragEvent<HTMLDivElement>) => void;
}) {
    return (
        <div
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={cn(
                "group relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed transition",
                dragActive ? "border-foreground bg-accent" : "border-border bg-secondary/35 hover:border-foreground/35",
            )}
        >
            {refImage ? (
                <>
                    <img src={refImage.url} alt={title} className="size-full object-cover" />
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 py-1.5 text-[11px] font-medium text-white">
                        {title}
                    </div>
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={onRemove}
                        aria-label={`移除${title}`}
                        className="absolute right-1.5 top-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100"
                    >
                        <X className="size-3.5" />
                    </button>
                </>
            ) : (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={onPick}
                    className="flex size-full cursor-pointer flex-col items-center justify-center gap-1.5 p-2 text-center"
                >
                    <div className="flex size-9 items-center justify-center rounded-full bg-card text-muted-foreground shadow-2xs">
                        <ImagePlus className="size-4" />
                    </div>
                    <span className="text-xs font-medium text-foreground">{title}</span>
                    <span className="text-[10px] text-muted-foreground">{hint}</span>
                </button>
            )}
        </div>
    );
}
