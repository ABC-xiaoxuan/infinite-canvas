import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { App, Alert, Button, Empty, Image, Input, InputNumber, Modal, Progress, Select, Space, Table, Tag, Tooltip } from "antd";
import { CheckCircle2, Copy, Download, FileText, FolderOpen, FolderPlus, ImagePlus, Layers, LayoutGrid, PanelLeftClose, PanelLeftOpen, Play, RefreshCw, Save, Square, Trash2, Upload, X } from "lucide-react";
import { saveAs } from "file-saver";

import { createZip } from "@/lib/zip";
import { decodeText, mappingHasErrors, parseNameLines, dedupeFileNames, type MappingIssue } from "@/lib/batch/sku-mapping";
import { runWithConcurrency } from "@/lib/batch/batch-queue";
import type { BatchPreset } from "@/lib/batch/presets";
import { useAllBatchPresets, useBatchPresetStore } from "@/stores/use-batch-preset-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAssetStore } from "@/stores/use-asset-store";
import { uploadImage } from "@/services/image-storage";
import { planVariants, rebuildMapping, runVariant, sortInputs, toInputAsset, WARNING_TEXT, type DimensionValues, type InputAsset, type JobContext, type OutputVariant } from "@/pages/batch/batch-job";
import { buildCanvasNodes } from "@/pages/batch/canvas-output";
import { PresetParamsEditor } from "@/pages/batch/components/preset-params-editor";

type Phase = "idle" | "previewing" | "awaitingConfirm" | "running" | "done";

const PREVIEW_INPUTS = 2;
const AI_CONCURRENCY = 3;
const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const ISSUE_TEXT: Record<MappingIssue, string> = {
    missingName: "TXT 中没有对应行",
    missingImage: "缺少该编号的图片",
    duplicateNumber: "图片编号重复",
    noNumber: "文件名不是纯数字编号",
    emptyName: "名称为空",
};
const PHASE_TEXT: Record<Phase, string> = { idle: "等待中", previewing: "预览中", awaitingConfirm: "待确认", running: "批量处理中", done: "完成" };

export default function BatchPage() {
    const { message, modal } = App.useApp();
    const navigate = useNavigate();
    const presets = useAllBatchPresets();
    const savePreset = useBatchPresetStore((state) => state.savePreset);
    const deletePreset = useBatchPresetStore((state) => state.deletePreset);
    const aiConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const projects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const addAsset = useAssetStore((state) => state.addAsset);

    const saveVariantToAssets = async (variant: OutputVariant) => {
        if (!variant.blob) return;
        try {
            const uploaded = await uploadImage(variant.blob);
            addAsset({
                kind: "image",
                title: variant.fileName.replace(/\.[^.]+$/, "") || "批量成品",
                coverUrl: uploaded.url,
                tags: ["多图批量"],
                source: "多图到多图",
                data: {
                    dataUrl: uploaded.url,
                    storageKey: uploaded.storageKey,
                    width: uploaded.width,
                    height: uploaded.height,
                    bytes: uploaded.bytes,
                    mimeType: uploaded.mimeType,
                },
                metadata: { source: "batch", variantId: variant.id },
            });
            message.success(`「${variant.fileName}」已收藏到我的资产`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "收藏到我的资产失败");
        }
    };

    const [presetId, setPresetId] = useState(presets[0].id);
    const [preset, setPreset] = useState<BatchPreset>(() => structuredClone(presets[0]));
    const [inputs, setInputs] = useState<InputAsset[]>([]);
    const [template, setTemplate] = useState<File | null>(null);
    const [sceneRefs, setSceneRefs] = useState<File[]>([]);
    const [refFile, setRefFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
    const [encoding, setEncoding] = useState<"utf-8" | "gbk">("utf-8");
    const [names, setNames] = useState<string[]>([]);
    const [refError, setRefError] = useState("");
    const [dimensionValues, setDimensionValues] = useState<DimensionValues>({});
    const [dimensionOffsets, setDimensionOffsets] = useState<Record<string, Record<string, number>>>({});
    const [skuOverrides, setSkuOverrides] = useState<JobContext["skuOverrides"]>({});
    const [variants, setVariants] = useState<OutputVariant[]>([]);
    const [phase, setPhase] = useState<Phase>("idle");
    const [stale, setStale] = useState(false);
    const [canvasOpen, setCanvasOpen] = useState(false);
    const [canvasTarget, setCanvasTarget] = useState<string>("new");
    const [placing, setPlacing] = useState(false);
    const [dragTarget, setDragTarget] = useState<"inputs" | "ref" | null>(null);
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const controllerRef = useRef<AbortController | null>(null);
    const inputFileRef = useRef<HTMLInputElement>(null);
    const folderRef = useRef<HTMLInputElement>(null);
    const templateRef = useRef<HTMLInputElement>(null);
    const sceneRef = useRef<HTMLInputElement>(null);
    const refFileRef = useRef<HTMLInputElement>(null);

    const isSku = preset.executor === "sku";
    const isDimension = preset.executor === "dimension";
    const isScene = preset.executor === "scene";
    const mapping = useMemo(() => (isSku ? rebuildMapping(inputs, names) : []), [inputs, isSku, names]);
    const busy = phase === "previewing" || phase === "running";
    const previewInputIds = useMemo(() => new Set(inputs.slice(0, PREVIEW_INPUTS).map((input) => input.id)), [inputs]);
    const totals = useMemo(() => {
        const done = variants.filter((v) => v.status === "success").length;
        const failed = variants.filter((v) => v.status === "failed").length;
        return { done, failed, total: variants.length };
    }, [variants]);

    // 参考 TXT 按编码重新解码
    useEffect(() => {
        if (!refFile) {
            setNames([]);
            setRefError("");
            return;
        }
        try {
            const text = decodeText(refFile.bytes, encoding);
            setRefError("");
            if (isSku) setNames(parseNameLines(text).map((line) => (refFile.name.toLowerCase().endsWith(".csv") ? line.split(",")[0].trim() : line)));
            if (isDimension) applyDimensionCsv(text);
        } catch {
            setNames([]);
            setRefError(`文件不是有效的 ${encoding.toUpperCase()} 编码，请切换编码后重试，避免生成乱码名称。`);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refFile, encoding, isSku, isDimension]);

    // 参数或素材变化后旧预览失效
    const invalidate = () => {
        if (phase === "awaitingConfirm" || phase === "done") setStale(true);
    };
    useEffect(invalidate, [preset, template, sceneRefs, names, dimensionValues, dimensionOffsets, skuOverrides, inputs]); // eslint-disable-line react-hooks/exhaustive-deps

    const inputsRef = useRef<InputAsset[]>(inputs);
    const variantsRef = useRef<OutputVariant[]>(variants);
    inputsRef.current = inputs;
    variantsRef.current = variants;

    useEffect(() => {
        return () => {
            controllerRef.current?.abort();
            inputsRef.current.forEach((input) => URL.revokeObjectURL(input.url));
            variantsRef.current.forEach((variant) => {
                if (variant.url) URL.revokeObjectURL(variant.url);
            });
        };
    }, []);

    const selectPreset = (id: string) => {
        const next = presets.find((item) => item.id === id);
        if (!next || busy) return;
        setPresetId(id);
        setPreset(structuredClone(next));
        resetResults();
        setRefFile(null);
    };

    const resetResults = () => {
        variants.forEach((variant) => variant.url && URL.revokeObjectURL(variant.url));
        setVariants([]);
        setPhase("idle");
        setStale(false);
    };

    const addInputs = (files: FileList | File[] | null) => {
        const list = Array.from(files || []).filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name));
        if (!list.length) return;
        setInputs((value) => sortInputs([...value, ...list.map(toInputAsset)]));
    };

    const dropProps = (target: "inputs" | "ref") => ({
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
            if (busy) return;
            const list = Array.from(e.dataTransfer.files || []).filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(file.name));
            if (!list.length) return;
            if (target === "inputs") addInputs(list);
            else if (isSku) setTemplate(list[0]);
            else setSceneRefs((value) => [...value, ...list]);
        },
    });

    const removeInput = (id: string) => {
        setInputs((value) => value.filter((input) => (input.id === id ? (URL.revokeObjectURL(input.url), false) : true)));
        setVariants((value) => value.filter((variant) => variant.inputId !== id));
    };

    const moveInput = (index: number, offset: number) =>
        setInputs((value) => {
            const next = [...value];
            const target = index + offset;
            if (target < 0 || target >= next.length) return value;
            [next[index], next[target]] = [next[target], next[index]];
            return next;
        });

    const applyDimensionCsv = (text: string) => {
        const lines = parseNameLines(text).map((line) => line.split(/[,\t，]/).map((cell) => cell.trim()));
        if (!lines.length) return;
        const header = lines[0];
        const headerIsLabel = header.slice(1).some((cell) => preset.dimension?.items.some((item) => item.label === cell));
        const columns = headerIsLabel ? header.slice(1).map((cell) => preset.dimension!.items.find((item) => item.label === cell)?.id) : preset.dimension!.items.map((item) => item.id);
        const rows = headerIsLabel ? lines.slice(1) : lines;
        const next: DimensionValues = {};
        for (const row of rows) {
            const key = row[0];
            const input = inputs.find((item) => item.file.name === key || String(item.number) === key || item.file.name.replace(/\.[^.]+$/, "") === key);
            if (!input) continue;
            next[input.id] = Object.fromEntries(columns.flatMap((id, index) => (id ? [[id, row[index + 1] || ""]] : [])));
        }
        setDimensionValues((value) => ({ ...value, ...next }));
        message.success(`已从参考文件读取 ${Object.keys(next).length} 张图的尺寸`);
    };

    const validate = () => {
        if (!inputs.length) return "请先导入原始图片";
        if (preset.referenceImageRequired && isSku && !template) return `请上传${preset.referenceImageRole}`;
        if (preset.referenceFileRequired && !refFile) return `请上传${preset.referenceFileRole}`;
        if (refError) return refError;
        if (isSku && mappingHasErrors(mapping)) return "编号与名称映射存在异常，请先在对应表中修正";
        if (isDimension) {
            const missing = inputs.filter((input) => !Object.values(dimensionValues[input.id] || {}).some((value) => value.trim()));
            if (missing.length) return `还有 ${missing.length} 张图没有尺寸数据（如 ${missing[0].file.name}），不会自动编造尺寸`;
        }
        if (isScene && !isAiConfigReady(aiConfig, aiConfig.imageModel || aiConfig.model)) return "需要配置：多场景图依赖已配置的生图接口与 API Key";
        return "";
    };

    const context = (): JobContext => ({ preset, inputs, template, sceneRefs, mapping, names, skuOverrides, dimensionValues, dimensionOffsets, aiConfig });

    const execute = async (targets: OutputVariant[]) => {
        const controller = new AbortController();
        controllerRef.current = controller;
        const ctx = context();
        const ids = new Set(targets.map((target) => target.id));
        setVariants((value) => value.map((variant) => (ids.has(variant.id) ? { ...variant, status: "pending", error: undefined } : variant)));
        await runWithConcurrency(
            targets,
            isScene ? AI_CONCURRENCY : 1,
            async (target) => {
                setVariants((value) => value.map((variant) => (variant.id === target.id ? { ...variant, status: "running" } : variant)));
                try {
                    const result = await runVariant(target, ctx, controller.signal);
                    const url = URL.createObjectURL(result.blob!);
                    setVariants((value) => value.map((variant) => (variant.id === target.id ? (variant.url && URL.revokeObjectURL(variant.url), { ...variant, ...result, url, status: "success" }) : variant)));
                } catch (error) {
                    const text = controller.signal.aborted ? "已取消" : error instanceof Error ? error.message : "生成失败";
                    setVariants((value) => value.map((variant) => (variant.id === target.id ? { ...variant, status: "failed", error: text } : variant)));
                }
            },
            controller.signal,
        );
        if (controller.signal.aborted) setVariants((value) => value.map((variant) => (ids.has(variant.id) && variant.status === "pending" ? { ...variant, status: "failed", error: "已取消" } : variant)));
        controllerRef.current = null;
    };

    const startPreview = async () => {
        const error = validate();
        if (error) {
            message.warning(error);
            if (error.startsWith("需要配置")) openConfigDialog(true);
            return;
        }
        resetResults();
        const planned = planVariants(context()).map((variant) => ({ ...variant, preview: previewInputIds.has(variant.inputId) }));
        setVariants(planned);
        setPhase("previewing");
        await execute(planned.filter((variant) => variant.preview));
        setPhase(planned.every((variant) => variant.preview) ? "done" : "awaitingConfirm");
    };

    const confirmBatch = async () => {
        if (stale) {
            message.warning("参数或素材已修改，旧预览已失效，请重新预览确认");
            return;
        }
        setPhase("running");
        await execute(variants.filter((variant) => !variant.preview));
        setPhase("done");
    };

    const retry = async (variant: OutputVariant) => {
        const previous = phase;
        setPhase(previous === "awaitingConfirm" ? "previewing" : "running");
        await execute([variant]);
        setPhase(previous === "awaitingConfirm" ? "awaitingConfirm" : "done");
    };

    const retryFailed = async () => {
        const failed = variants.filter((variant) => variant.status === "failed" && (phase !== "awaitingConfirm" || variant.preview));
        if (!failed.length) return;
        const previous = phase;
        setPhase("running");
        await execute(failed);
        setPhase(previous === "awaitingConfirm" ? "awaitingConfirm" : "done");
    };

    const cancel = () => controllerRef.current?.abort();

    const downloadOne = (variant: OutputVariant) => variant.blob && saveAs(variant.blob, variant.fileName);

    const downloadZip = async (inputId?: string) => {
        const done = variants.filter((variant) => variant.status === "success" && variant.blob && (!inputId || variant.inputId === inputId));
        if (!done.length) return;
        const names = dedupeFileNames(done.map((variant) => variant.fileName));
        const zip = await createZip(done.map((variant, index) => ({ name: names[index], data: variant.blob! })));
        saveAs(zip, `${preset.name}-${done.length}张.zip`);
    };

    const placeOnCanvas = async () => {
        setPlacing(true);
        try {
            const projectId = canvasTarget === "new" ? createProject(`${preset.name} ${new Date().toLocaleString()}`) : canvasTarget;
            const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
            const nodes = await buildCanvasNodes(inputs, variants, project?.nodes || [], preset.name);
            if (!nodes.length) throw new Error("没有可放回画布的成品");
            updateProject(projectId, { nodes: [...(project?.nodes || []), ...nodes] });
            setCanvasOpen(false);
            message.success(`已放入画布：${nodes.filter((node) => node.type === "group").length} 组`);
            navigate(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "放入画布失败");
        } finally {
            setPlacing(false);
        }
    };

    const saveAsNewPreset = () => {
        let name = `${preset.name}（副本）`;
        modal.confirm({
            title: "保存为新快捷词",
            content: <Input defaultValue={name} onChange={(event) => (name = event.target.value)} />,
            onOk: () => {
                const id = savePreset({ ...preset, id: "", name: name.trim() || preset.name });
                setPresetId(id);
                message.success("已保存快捷词");
            },
        });
    };

    const updateCustomPreset = () => {
        savePreset(preset);
        message.success("已更新快捷词");
    };

    const removeCustomPreset = () =>
        modal.confirm({
            title: `删除快捷词「${preset.name}」？`,
            okButtonProps: { danger: true },
            onOk: () => {
                deletePreset(preset.id);
                selectPreset(presets[0].id);
            },
        });

    const expectedPerInput = isScene ? preset.scene!.perImage : 1;
    const expectedTotal = isSku ? mapping.filter((row) => row.imageIndex !== undefined).length : inputs.length * expectedPerInput;
    const previewCount = Math.min(PREVIEW_INPUTS, inputs.length) * expectedPerInput;

    return (
        <div className="flex h-full min-h-0 flex-col overflow-hidden bg-muted/20">
            <div className="shrink-0 border-b border-border/80 bg-card/80 px-3 py-2 backdrop-blur-sm">
                <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <Tooltip title={sidebarOpen ? "收起左侧配置栏，获得更宽预览视野" : "展开左侧配置栏"}>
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
                            <Layers className="size-4 text-primary" />
                            <span>多图到多图</span>
                        </div>
                        <span className="hidden text-xs text-muted-foreground sm:inline">先预览前两张原图结果，确认后再批量生成</span>
                    </div>
                    <Tag className="m-0">{totals.failed && phase === "done" ? "部分失败" : PHASE_TEXT[phase]}</Tag>
                </div>
            </div>

            <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
                {sidebarOpen ? (
                    <section className="flex w-full shrink-0 flex-col overflow-hidden rounded-xl border border-border/80 bg-card shadow-sm lg:min-h-0 lg:w-[392px]">
                        <div className="thin-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3.5">
                            <div className="space-y-2">
                                <div className="text-xs font-semibold text-muted-foreground">快捷词模板</div>
                                <Select value={presetId} onChange={selectPreset} disabled={busy} className="w-full" options={presets.map((item) => ({ value: item.id, label: item.builtin ? item.name : `${item.name}（自定义）` }))} />
                                <div className="text-xs leading-relaxed text-muted-foreground">{preset.description}</div>
                                <Space wrap size={4}>
                                    <Button size="small" icon={<Save className="size-3.5" />} onClick={saveAsNewPreset}>
                                        保存为新快捷词
                                    </Button>
                                    {!preset.builtin ? (
                                        <>
                                            <Button size="small" icon={<Copy className="size-3.5" />} onClick={updateCustomPreset}>
                                                更新当前快捷词
                                            </Button>
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={removeCustomPreset}>
                                                删除
                                            </Button>
                                        </>
                                    ) : null}
                                </Space>
                            </div>

                            <div
                                {...dropProps("inputs")}
                                className={`space-y-2 rounded-lg border p-2.5 transition ${dragTarget === "inputs" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-dashed border-border bg-muted/20"}`}
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold">原始图片（{inputs.length}）</span>
                                    <Space size={4}>
                                        <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => inputFileRef.current?.click()} disabled={busy}>
                                            文件
                                        </Button>
                                        <Button size="small" icon={<FolderOpen className="size-3.5" />} onClick={() => folderRef.current?.click()} disabled={busy}>
                                            文件夹
                                        </Button>
                                        {inputs.length ? (
                                            <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} disabled={busy} onClick={() => (inputs.forEach((input) => URL.revokeObjectURL(input.url)), setInputs([]), resetResults())} />
                                        ) : null}
                                    </Space>
                                </div>
                                <input ref={inputFileRef} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(event) => (addInputs(event.target.files), (event.target.value = ""))} />
                                <input ref={folderRef} type="file" multiple hidden {...{ webkitdirectory: "" }} onChange={(event) => (addInputs(event.target.files), (event.target.value = ""))} />
                                <div className="thin-scrollbar grid max-h-56 grid-cols-4 gap-2 overflow-y-auto">
                                    {inputs.map((input, index) => (
                                        <div key={input.id} className="group relative aspect-square overflow-hidden rounded-md border border-border bg-card" title={input.file.name}>
                                            <img src={input.url} alt={input.file.name} className="size-full object-contain" />
                                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[10px] text-white">{input.file.name}</span>
                                            <span className="absolute left-1 top-1 rounded bg-black/55 px-1 text-[10px] text-white">{index + 1}</span>
                                            {!busy ? (
                                                <div className="absolute right-1 top-1 hidden gap-0.5 group-hover:flex">
                                                    {!isSku ? (
                                                        <>
                                                            <button type="button" className="rounded bg-black/60 px-1 text-[10px] text-white" onClick={() => moveInput(index, -1)}>
                                                                ←
                                                            </button>
                                                            <button type="button" className="rounded bg-black/60 px-1 text-[10px] text-white" onClick={() => moveInput(index, 1)}>
                                                                →
                                                            </button>
                                                        </>
                                                    ) : null}
                                                    <button type="button" className="rounded bg-black/60 p-0.5 text-white" onClick={() => removeInput(input.id)} aria-label="移除">
                                                        <X className="size-3" />
                                                    </button>
                                                </div>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                                {!inputs.length ? <div className="text-xs text-muted-foreground">支持拖拽图片到此处上传，或选择 PNG / JPG / WebP。{isSku ? "SKU 任务需把图片命名为 1.png、2.jpg …" : ""}</div> : null}
                            </div>

                            {isSku || isScene ? (
                                <div
                                    {...dropProps("ref")}
                                    className={`space-y-2 rounded-lg border p-2.5 transition ${dragTarget === "ref" ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-dashed border-border bg-muted/20"}`}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold">
                                            参考图 · {preset.referenceImageRole}
                                            {preset.referenceImageRequired ? <span className="text-destructive"> *</span> : null}
                                        </span>
                                        <Button size="small" icon={<ImagePlus className="size-3.5" />} disabled={busy} onClick={() => (isSku ? templateRef : sceneRef).current?.click()}>
                                            上传
                                        </Button>
                                    </div>
                                    <input ref={templateRef} type="file" accept={IMAGE_ACCEPT} hidden onChange={(event) => (setTemplate(event.target.files?.[0] || null), (event.target.value = ""))} />
                                    <input ref={sceneRef} type="file" accept={IMAGE_ACCEPT} multiple hidden onChange={(event) => (setSceneRefs((value) => [...value, ...Array.from(event.target.files || [])]), (event.target.value = ""))} />
                                    <div className="flex flex-wrap gap-2">
                                        {(isSku ? (template ? [template] : []) : sceneRefs).map((file, index) => (
                                            <div key={`${file.name}-${index}`} className="group relative size-16 overflow-hidden rounded-md border border-border bg-card">
                                                <FilePreview file={file} />
                                                <button type="button" className="absolute right-1 top-1 hidden rounded bg-black/60 p-0.5 text-white group-hover:block" onClick={() => (isSku ? setTemplate(null) : setSceneRefs((value) => value.filter((_, i) => i !== index)))}>
                                                    <X className="size-3" />
                                                </button>
                                            </div>
                                        ))}
                                        {!(isSku ? template : sceneRefs.length) ? <div className="text-xs text-muted-foreground">支持点击上传或直接拖拽图片到此处</div> : null}
                                    </div>
                                </div>
                            ) : null}

                            {isSku || isDimension ? (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold">
                                            参考文件
                                            {preset.referenceFileRequired ? <span className="text-destructive"> *</span> : null}
                                        </span>
                                        <Space size={4}>
                                            <Select size="small" value={encoding} onChange={setEncoding} options={[{ value: "utf-8", label: "UTF-8" }, { value: "gbk", label: "GBK" }]} className="w-24" />
                                            <Button size="small" icon={<FileText className="size-3.5" />} disabled={busy} onClick={() => refFileRef.current?.click()}>
                                                上传
                                            </Button>
                                        </Space>
                                    </div>
                                    <input ref={refFileRef} type="file" accept=".txt,.csv,text/plain,text/csv" hidden onChange={async (event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = "";
                                        if (file) setRefFile({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
                                    }} />
                                    <div className="text-xs text-muted-foreground">{preset.referenceFileRole}</div>
                                    {refFile ? (
                                        <div className="flex items-center justify-between rounded-md bg-secondary/70 px-2.5 py-1.5 text-xs">
                                            <span className="truncate">
                                                {refFile.name}
                                                {isSku ? ` · ${names.length} 个有效名称` : ""}
                                            </span>
                                            <Button size="small" type="text" icon={<X className="size-3.5" />} onClick={() => setRefFile(null)} />
                                        </div>
                                    ) : null}
                                    {refError ? <Alert type="error" showIcon title={refError} /> : null}
                                </div>
                            ) : null}

                            <div className="space-y-2">
                                <div className="text-xs font-semibold text-muted-foreground">任务参数</div>
                                <PresetParamsEditor preset={preset} onChange={setPreset} />
                            </div>

                            {isScene ? (
                                <Alert
                                    type="info"
                                    showIcon
                                    title={`预计输出 ${inputs.length} × ${expectedPerInput} = ${expectedTotal} 张，预览 ${previewCount} 张`}
                                    description={`每张图调用一次生图接口（最多 ${AI_CONCURRENCY} 个同时进行，失败不自动重试），会消耗相应额度。当前为 AI 重绘模式：接口会重绘整张图，商品可能被改动，请逐张人工复核。`}
                                />
                            ) : null}
                        </div>

                        <div className="shrink-0 border-t border-border/80 bg-card/95 px-4 py-3 backdrop-blur-sm">
                            <Button type="primary" size="large" block icon={<Play className="size-4" />} loading={phase === "previewing"} disabled={busy} onClick={() => void startPreview()}>
                                {variants.length ? "重新预览前两张" : "预览前两张"}
                            </Button>
                        </div>
                    </section>
                ) : null}

                <section className="thin-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl border border-border/80 bg-card p-4 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-3">
                        <div className="flex items-center gap-2">
                            <h2 className="text-sm font-semibold">处理结果</h2>
                            {variants.length ? (
                                <span className="text-xs text-muted-foreground">
                                    {totals.done} / {totals.total} 成功{totals.failed ? `，${totals.failed} 失败` : ""}
                                </span>
                            ) : null}
                        </div>
                        <Space wrap size={6}>
                            {busy ? (
                                <Button size="small" danger icon={<Square className="size-3.5" />} onClick={cancel}>
                                    取消
                                </Button>
                            ) : null}
                            {phase === "awaitingConfirm" ? (
                                <Button size="small" type="primary" icon={<CheckCircle2 className="size-4" />} disabled={stale} onClick={() => void confirmBatch()}>
                                    确认并批量生成剩余 {variants.filter((variant) => !variant.preview).length} 张
                                </Button>
                            ) : null}
                            {totals.failed && !busy ? (
                                <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={() => void retryFailed()}>
                                    重试失败项
                                </Button>
                            ) : null}
                            {totals.done && !busy ? (
                                <>
                                    <Button size="small" icon={<Download className="size-3.5" />} onClick={() => void downloadZip()}>
                                        全部 ZIP
                                    </Button>
                                    <Button size="small" type="primary" icon={<LayoutGrid className="size-3.5" />} onClick={() => setCanvasOpen(true)}>
                                        放入画布
                                    </Button>
                                </>
                            ) : null}
                        </Space>
                    </div>
                    {variants.length ? <Progress percent={Math.round(((totals.done + totals.failed) / Math.max(1, totals.total)) * 100)} size="small" status={totals.failed ? "exception" : undefined} /> : null}
                    {stale ? <Alert type="warning" showIcon title="参数或素材已修改，旧预览可能失效，请重新预览确认后再批量生成。" /> : null}

                    {isSku && inputs.length ? <SkuMappingTable mapping={mapping} inputs={inputs} names={names} onNamesChange={setNames} skuOverrides={skuOverrides} onOverride={setSkuOverrides} disabled={busy} /> : null}
                    {isDimension && inputs.length ? <DimensionTable preset={preset} inputs={inputs} values={dimensionValues} onChange={setDimensionValues} offsets={dimensionOffsets} onOffsets={setDimensionOffsets} disabled={busy} /> : null}

                    {variants.length ? (
                        <div className="space-y-4">
                            {inputs.map((input) => {
                                const group = variants.filter((variant) => variant.inputId === input.id);
                                if (!group.length) return null;
                                return (
                                    <div key={input.id} className="rounded-xl border border-border/80 bg-muted/15 p-3">
                                        <div className="mb-2.5 flex items-center justify-between gap-2">
                                            <div className="flex min-w-0 items-center gap-2">
                                                <img src={input.url} alt="" className="size-8 rounded-md border border-border bg-card object-contain" />
                                                <span className="truncate text-sm font-medium">{input.file.name}</span>
                                                {previewInputIds.has(input.id) ? <Tag className="m-0" color="blue">预览</Tag> : null}
                                            </div>
                                            <Button size="small" type="text" icon={<Download className="size-3.5" />} disabled={!group.some((variant) => variant.status === "success")} onClick={() => void downloadZip(input.id)}>
                                                本组 ZIP
                                            </Button>
                                        </div>
                                        <div className={`grid gap-3 ${sidebarOpen ? "sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" : "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"}`}>
                                            {group.map((variant) => (
                                                <VariantCard key={variant.id} variant={variant} busy={busy} onRetry={() => void retry(variant)} onSaveAsset={() => void saveVariantToAssets(variant)} onDownload={() => downloadOne(variant)} />
                                            ))}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : !inputs.length ? (
                        <Empty description="导入原始图片后在这里查看对应表和结果" className="my-auto py-16" />
                    ) : null}
                </section>
            </main>

            <Modal title="放入画布" open={canvasOpen} onCancel={() => setCanvasOpen(false)} onOk={() => void placeOnCanvas()} confirmLoading={placing} okText="放入">
                <div className="space-y-2">
                    <div className="text-xs text-muted-foreground">每张原图一个分组：原图 + 全部成品，放在所选画布现有内容的右侧。</div>
                    <Select value={canvasTarget} onChange={setCanvasTarget} className="w-full" options={[{ value: "new", label: "新建画布" }, ...projects.map((project) => ({ value: project.id, label: project.title }))]} />
                </div>
            </Modal>
        </div>
    );
}

function FilePreview({ file }: { file: File }) {
    const [url, setUrl] = useState("");
    useEffect(() => {
        const next = URL.createObjectURL(file);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [file]);
    return url ? <img src={url} alt={file.name} className="size-full object-contain" /> : null;
}

function VariantCard({ variant, busy, onRetry, onSaveAsset, onDownload }: { variant: OutputVariant; busy: boolean; onRetry: () => void; onSaveAsset: () => void; onDownload: () => void }) {
    return (
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card shadow-2xs">
            <div className="flex aspect-square items-center justify-center bg-black/[0.03] dark:bg-white/[0.04]">
                {variant.status === "success" && variant.url ? (
                    <Image src={variant.url} alt={variant.fileName} className="!size-full object-contain" rootClassName="!size-full" />
                ) : variant.status === "failed" ? (
                    <div className="px-3 text-center text-sm text-red-500">{variant.error}</div>
                ) : (
                    <div className="text-sm text-muted-foreground">{variant.status === "running" ? "处理中…" : "等待中"}</div>
                )}
            </div>
            <div className="space-y-1 p-2">
                <div className="truncate text-xs font-medium" title={variant.fileName}>
                    {variant.fileName}
                </div>
                {variant.warnings.map((warning) => (
                    <Tag key={warning} color="orange" className="m-0 !whitespace-normal text-[11px]">
                        {WARNING_TEXT[warning]}
                    </Tag>
                ))}
                <div className="flex justify-end gap-1">
                    <Tooltip title="收藏到我的资产">
                        <Button size="small" type="text" icon={<FolderPlus className="size-3.5" />} disabled={variant.status !== "success" || !variant.blob} onClick={onSaveAsset} />
                    </Tooltip>
                    <Tooltip title="单张重新生成">
                        <Button size="small" type="text" icon={<RefreshCw className="size-3.5" />} disabled={busy || variant.status === "running"} onClick={onRetry} />
                    </Tooltip>
                    <Tooltip title="下载">
                        <Button size="small" type="text" icon={<Download className="size-3.5" />} disabled={variant.status !== "success"} onClick={onDownload} />
                    </Tooltip>
                </div>
            </div>
        </div>
    );
}

function SkuMappingTable({
    mapping,
    inputs,
    names,
    onNamesChange,
    skuOverrides,
    onOverride,
    disabled,
}: {
    mapping: ReturnType<typeof rebuildMapping>;
    inputs: InputAsset[];
    names: string[];
    onNamesChange: (names: string[]) => void;
    skuOverrides: JobContext["skuOverrides"];
    onOverride: (value: JobContext["skuOverrides"]) => void;
    disabled: boolean;
}) {
    const errors = mapping.filter((row) => row.issues.length).length;
    return (
        <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold">编号—原图—名称对应表</span>
                <span className="text-muted-foreground">
                    图片 {inputs.length} 张 · 名称 {names.length} 行
                </span>
                {errors ? <Tag color="red" className="m-0">{errors} 处异常，修正后才能生成</Tag> : <Tag color="green" className="m-0">全部匹配</Tag>}
            </div>
            <Table
                size="small"
                rowKey={(row) => `${row.number}-${row.imageIndex ?? "none"}-${row.fileName ?? ""}`}
                pagination={mapping.length > 20 ? { pageSize: 20, size: "small" } : false}
                dataSource={mapping}
                columns={[
                    { title: "编号", dataIndex: "number", width: 64, render: (value) => value ?? "—" },
                    {
                        title: "原图",
                        width: 160,
                        render: (_, row) =>
                            row.imageIndex !== undefined ? (
                                <div className="flex items-center gap-2">
                                    <img src={inputs[row.imageIndex].url} alt="" className="size-10 rounded object-contain" />
                                    <span className="truncate text-xs">{row.fileName}</span>
                                </div>
                            ) : (
                                "—"
                            ),
                    },
                    {
                        title: "SKU 名称（可修改）",
                        render: (_, row) =>
                            row.number && row.number >= 1 ? (
                                <Input
                                    size="small"
                                    disabled={disabled}
                                    value={names[row.number - 1] ?? ""}
                                    onChange={(event) => {
                                        const next = [...names];
                                        while (next.length < row.number!) next.push("");
                                        next[row.number! - 1] = event.target.value;
                                        onNamesChange(next);
                                    }}
                                />
                            ) : (
                                "—"
                            ),
                    },
                    {
                        title: "单独字号",
                        width: 96,
                        render: (_, row) => {
                            const id = row.imageIndex !== undefined ? inputs[row.imageIndex].id : "";
                            return id ? <InputNumber size="small" min={8} max={300} placeholder="默认" disabled={disabled} value={skuOverrides[id]?.maxFontSize} onChange={(value) => onOverride({ ...skuOverrides, [id]: { ...skuOverrides[id], maxFontSize: value ? Number(value) : undefined } })} /> : null;
                        },
                    },
                    { title: "状态", width: 150, render: (_, row) => (row.issues.length ? row.issues.map((issue) => <Tag key={issue} color="red" className="m-0 mb-0.5">{ISSUE_TEXT[issue]}</Tag>) : <Tag color="green" className="m-0">正常</Tag>) },
                ]}
            />
        </div>
    );
}

function DimensionTable({
    preset,
    inputs,
    values,
    onChange,
    offsets,
    onOffsets,
    disabled,
}: {
    preset: BatchPreset;
    inputs: InputAsset[];
    values: DimensionValues;
    onChange: (values: DimensionValues) => void;
    offsets: Record<string, Record<string, number>>;
    onOffsets: (value: Record<string, Record<string, number>>) => void;
    disabled: boolean;
}) {
    const items = preset.dimension!.items;
    return (
        <div className="space-y-2">
            <div className="text-sm">
                <span className="font-semibold">逐张尺寸数据</span>
                <span className="ml-2 text-muted-foreground">数值只来自这里填写或参考文件导入；“偏移”用于单张微调标注线位置（像素，正数远离商品）。</span>
            </div>
            <Table
                size="small"
                rowKey="id"
                pagination={inputs.length > 20 ? { pageSize: 20, size: "small" } : false}
                dataSource={inputs}
                columns={[
                    {
                        title: "原图",
                        width: 160,
                        render: (_, input) => (
                            <div className="flex items-center gap-2">
                                <img src={input.url} alt="" className="size-10 rounded object-contain" />
                                <span className="truncate text-xs">{input.file.name}</span>
                            </div>
                        ),
                    },
                    ...items.map((item) => ({
                        title: `${item.label}（${item.unit}）`,
                        render: (_: unknown, input: InputAsset) => (
                            <Space.Compact>
                                <Input size="small" disabled={disabled} value={values[input.id]?.[item.id] || ""} placeholder="数值" onChange={(event) => onChange({ ...values, [input.id]: { ...values[input.id], [item.id]: event.target.value } })} className="!w-20" />
                                <InputNumber size="small" disabled={disabled} placeholder="偏移" value={offsets[input.id]?.[item.id]} onChange={(value) => onOffsets({ ...offsets, [input.id]: { ...offsets[input.id], [item.id]: Number(value) || 0 } })} className="!w-16" />
                            </Space.Compact>
                        ),
                    })),
                ]}
            />
        </div>
    );
}
