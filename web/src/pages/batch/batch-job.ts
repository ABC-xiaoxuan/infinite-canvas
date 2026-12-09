import { nanoid } from "nanoid";

import { requestEdit } from "@/services/api/image";
import { buildSkuMapping, padNumber, parseFileNumber, sanitizeFileName, type MappingRow } from "@/lib/batch/sku-mapping";
import { buildScenePrompt, pickScenes, type BatchPreset } from "@/lib/batch/presets";
import { fitToBoard, loadBitmap, renderDimensions, renderSku, type DimensionItem, type RenderWarning, type SkuOverride } from "@/lib/batch/render";
import { readFileAsDataUrl } from "@/lib/image-utils";
import type { AiConfig } from "@/stores/use-config-store";

export type InputAsset = { id: string; file: File; url: string; number: number | null };

export type VariantStatus = "pending" | "running" | "success" | "failed";

export type OutputVariant = {
    id: string;
    inputId: string;
    index: number;
    label: string;
    fileName: string;
    status: VariantStatus;
    preview: boolean;
    url?: string;
    blob?: Blob;
    width?: number;
    height?: number;
    warnings: RenderWarning[];
    error?: string;
};

export type DimensionValues = Record<string, Record<string, string>>;

export type JobContext = {
    preset: BatchPreset;
    inputs: InputAsset[];
    template: File | null;
    sceneRefs: File[];
    mapping: MappingRow[];
    names: string[];
    skuOverrides: Record<string, SkuOverride>;
    dimensionValues: DimensionValues;
    dimensionOffsets: Record<string, Record<string, number>>;
    aiConfig: AiConfig;
};

export const WARNING_TEXT: Record<RenderWarning, string> = {
    nameTooLong: "名称过长待处理（最小字号仍放不下）",
    lowContrast: "文字对比度不足，建议调整颜色/描边/底色",
    subjectOverlapsText: "商品主体与文字区冲突，需要人工调整",
    subjectNotDetected: "未检测到明显商品主体（可能是白色商品），需人工确认",
    subjectCovered: "模板遮挡区压到了商品主体，需要人工调整",
};

/** 按快捷词展开每张原图的输出槽位。 */
export function planVariants(ctx: Pick<JobContext, "preset" | "inputs" | "mapping">): OutputVariant[] {
    const { preset, inputs } = ctx;
    const ext = preset.format === "png" ? "png" : "jpg";
    if (preset.executor === "sku") {
        return ctx.mapping
            .filter((row) => row.imageIndex !== undefined && row.number !== null)
            .map((row) => ({ id: nanoid(), inputId: inputs[row.imageIndex!].id, index: 0, label: row.name, fileName: `${padNumber(row.number!)}_${sanitizeFileName(row.name)}.${ext}`, status: "pending" as const, preview: false, warnings: [] }));
    }
    return inputs.flatMap((input, order) => {
        const serial = padNumber(input.number ?? order + 1);
        if (preset.executor === "dimension") return [{ id: nanoid(), inputId: input.id, index: 0, label: "尺寸标注", fileName: `${serial}_尺寸标注.${ext}`, status: "pending" as const, preview: false, warnings: [] }];
        const scenes = pickScenes(preset.scene!, order);
        return scenes.map((scene, index) => ({ id: nanoid(), inputId: input.id, index, label: scene, fileName: `${serial}_场景${padNumber(index + 1, 2)}.${ext}`, status: "pending" as const, preview: false, warnings: [] }));
    });
}

export function sortInputs(inputs: InputAsset[]) {
    return [...inputs].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.file.name.localeCompare(b.file.name, undefined, { numeric: true }));
}

export function toInputAsset(file: File): InputAsset {
    return { id: nanoid(), file, url: URL.createObjectURL(file), number: parseFileNumber(file.name) };
}

export function rebuildMapping(inputs: InputAsset[], names: string[]) {
    return buildSkuMapping(
        inputs.map((input) => input.file.name),
        names,
    );
}

/** 执行单个输出槽位。返回成品；失败抛错由调用方记录。 */
export async function runVariant(variant: OutputVariant, ctx: JobContext, signal: AbortSignal): Promise<Pick<OutputVariant, "blob" | "width" | "height" | "warnings">> {
    const input = ctx.inputs.find((item) => item.id === variant.inputId);
    if (!input) throw new Error("原图已被移除");
    const { preset } = ctx;
    if (preset.executor === "sku") {
        const product = await loadBitmap(input.file);
        const template = ctx.template ? await loadBitmap(ctx.template) : null;
        try {
            return await renderSku(product, template, variant.label, preset.sku!, ctx.skuOverrides[input.id], preset.format);
        } finally {
            product.close();
            template?.close();
        }
    }
    if (preset.executor === "dimension") {
        const values = ctx.dimensionValues[input.id] || {};
        const offsets = ctx.dimensionOffsets[input.id] || {};
        const items: DimensionItem[] = preset.dimension!.items.map((item) => ({ ...item, value: values[item.id] || "", offset: offsets[item.id] ?? item.offset }));
        if (!items.some((item) => item.value.trim())) throw new Error("没有填写尺寸数据，不会自动编造尺寸");
        const product = await loadBitmap(input.file);
        try {
            return await renderDimensions(product, items, preset.dimension!.style, preset.format);
        } finally {
            product.close();
        }
    }
    const params = preset.scene!;
    const product = { id: input.id, name: input.file.name, type: input.file.type, dataUrl: await readFileAsDataUrl(input.file) };
    const refs = await Promise.all(ctx.sceneRefs.map(async (file) => ({ id: nanoid(), name: file.name, type: file.type, dataUrl: await readFileAsDataUrl(file) })));
    const prompt = buildScenePrompt(variant.label, params, refs.length > 0);
    const model = ctx.aiConfig.imageModel || ctx.aiConfig.model;
    const images = await requestEdit({ ...ctx.aiConfig, model, size: params.size, count: "1" }, prompt, [product, ...refs], { signal });
    const first = images[0];
    if (!first?.dataUrl) throw new Error("生图接口没有返回图片");
    const blob = await (await fetch(first.dataUrl)).blob();
    const dims = params.size.match(/^(\d+)[x:](\d+)$/);
    const ratio = dims ? Number(dims[1]) / Number(dims[2]) : 1;
    const width = 800;
    const height = Math.round(width / ratio);
    return fitToBoard(blob, width, height, preset.format);
}
