import type { DimensionItem, DimensionStyle, ExportFormat, SkuLayout } from "@/lib/batch/render";

export type BatchExecutor = "sku" | "dimension" | "scene";

export type ScenePresetParams = {
    perImage: number;
    strategy: "perImage" | "shared";
    scenes: string[];
    size: string;
    subjectRatio: number;
    realism: "写实" | "半写实" | "插画";
    shadow: "无" | "柔和" | "明显";
    lighting: string;
    forbidden: string;
};

export type BatchPreset = {
    id: string;
    builtin?: boolean;
    executor: BatchExecutor;
    name: string;
    description: string;
    referenceImageRole: string;
    referenceImageRequired: boolean;
    referenceFileRole: string;
    referenceFileRequired: boolean;
    format: ExportFormat;
    sku?: SkuLayout;
    dimension?: { items: Omit<DimensionItem, "value">[]; style: DimensionStyle };
    scene?: ScenePresetParams;
};

const FONT = `"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif`;

export const BUILTIN_PRESETS: BatchPreset[] = [
    {
        id: "builtin-sku",
        builtin: true,
        executor: "sku",
        name: "批量制作淘宝 SKU 图",
        description: "按图片编号（1.png、2.jpg…）与 TXT 行号一一对应，把商品图放进 SKU 模板并写入单行名称。",
        referenceImageRole: "SKU 模板",
        referenceImageRequired: true,
        referenceFileRole: "SKU 名称清单（TXT / CSV，每行一个）",
        referenceFileRequired: true,
        format: "png",
        sku: {
            width: 800,
            height: 800,
            productRect: { x: 0.08, y: 0.06, w: 0.84, h: 0.72 },
            textRect: { x: 0.06, y: 0.82, w: 0.88, h: 0.12 },
            coverRects: [],
            productAboveTemplate: true,
            text: { fontFamily: FONT, fontWeight: "700", color: "#1f1f1f", maxFontSize: 56, minFontSize: 24, align: "center" },
        },
    },
    {
        id: "builtin-dimension",
        builtin: true,
        executor: "dimension",
        name: "批量添加尺寸标注",
        description: "为每张商品图按真实尺寸数据画标注线。数值只来自你填写或导入的数据，不会根据图片推测。",
        referenceImageRole: "标注风格参考（可选，仅供对照）",
        referenceImageRequired: false,
        referenceFileRole: "尺寸数据（CSV：编号或文件名, 宽, 高, 长…，可选）",
        referenceFileRequired: false,
        format: "png",
        dimension: {
            items: [
                { id: "w", label: "宽", unit: "cm", side: "bottom", offset: 0 },
                { id: "h", label: "高", unit: "cm", side: "right", offset: 0 },
            ],
            style: { color: "#e5484d", lineWidth: 2, fontSize: 22, fontFamily: FONT, gap: 28, arrowSize: 12 },
        },
    },
    {
        id: "builtin-scene",
        builtin: true,
        executor: "scene",
        name: "白底图批量生成多场景图",
        description: "每张白底商品图生成 N 张不同背景的场景图（调用已配置的生图接口，AI 重绘模式，需人工复核商品是否保真）。",
        referenceImageRole: "场景参考图（可选）",
        referenceImageRequired: false,
        referenceFileRole: "通常不需要",
        referenceFileRequired: false,
        format: "png",
        scene: {
            perImage: 2,
            strategy: "perImage",
            scenes: ["庭院", "草坪", "花园", "室内客厅", "仓库", "纯色摄影棚"],
            size: "1:1",
            subjectRatio: 0.6,
            realism: "写实",
            shadow: "柔和",
            lighting: "自然光",
            forbidden: "额外商品、虚假配件、文字、水印",
        },
    },
];

/** 为场景任务拼提示词。强调只换背景，保持商品不变。 */
export function buildScenePrompt(scene: string, params: ScenePresetParams, hasSceneReference: boolean) {
    return [
        `把参考图中的商品放进新的场景：${scene}。`,
        hasSceneReference ? "背景风格参考随附的场景参考图。" : "",
        "严格保持商品本身不变：颜色、形状、尺寸比例、数量、结构、接头、标识和配件都必须与原图一致，不要增删任何部件，不要重新设计商品。",
        `只替换背景并让商品与场景自然融合：透视、接触位置、${params.shadow === "无" ? "不加阴影" : `${params.shadow}的接触阴影`}、亮度与色温协调，光照为${params.lighting}，整体${params.realism}风格。`,
        `商品约占画面 ${Math.round(params.subjectRatio * 100)}%，主体居中。`,
        params.forbidden ? `画面中不要出现：${params.forbidden}。` : "",
    ]
        .filter(Boolean)
        .join("\n");
}

/** 按策略为第 imageIndex 张原图挑选 N 个场景：perImage 时每张图轮换起点，shared 时所有图共用同一组。 */
export function pickScenes(params: ScenePresetParams, imageIndex: number) {
    const pool = params.scenes.length ? params.scenes : ["自然场景"];
    const start = params.strategy === "shared" ? 0 : (imageIndex * params.perImage) % pool.length;
    return Array.from({ length: params.perImage }, (_, i) => {
        const base = pool[(start + i) % pool.length];
        const round = Math.floor((start + i) / pool.length);
        return round > 0 ? `${base}（变化 ${round + 1}：换一个不同的角度与布置）` : base;
    });
}
