// 策划 Prompt 契约参考 linbei0/EcomGen (MIT License)
import { nanoid } from "nanoid";

import { requestEdit, requestImageQuestion, type AiTextMessage } from "@/services/api/image";
import { readFileAsDataUrl } from "@/lib/image-utils";
import type { AiConfig } from "@/stores/use-config-store";
import type { SuiteDetail } from "@/services/api/ecom";
import { ECOM_TEMPLATES, getEcomTemplate, PLATFORM_PLAYBOOKS, SHOT_ROLES, type PlanMode, type PlatformId, type ShotRole, type SuiteKind } from "@/lib/ecom/catalog";

export type EcomInputImage = {
    id: string;
    file: File;
    url: string;
    handle: string;
};

export type PlannedShotStatus = "pending" | "running" | "success" | "failed";

export type PlannedShot = {
    id: string;
    index: number;
    shotRole: ShotRole;
    assetType: string;
    displayName: string;
    headline: string;
    subheadline: string;
    size: string;
    pixelProtected: boolean;
    prompt: string;
    status: PlannedShotStatus;
    url?: string;
    blob?: Blob;
    width?: number;
    height?: number;
    error?: string;
};

export type SuitePlanResult = {
    productSummary: string;
    campaignStyleLock: string;
    shots: PlannedShot[];
};

export type PlanRequest = {
    aiConfig: AiConfig;
    productImages: EcomInputImage[];
    styleRefs: EcomInputImage[];
    suiteKind: SuiteKind;
    planMode: PlanMode;
    platform: PlatformId;
    requirement: string;
    copyLanguage: string;
    size: string;
    count: number;
    expertMode: boolean;
    pixelProtected: boolean;
    selectedTemplateIds: string[];
    selectedSuite: SuiteDetail | null;
    selectedSuiteShotIds: string[];
    onDelta?: (text: string) => void;
    signal?: AbortSignal;
};

const PLANNER_SYSTEM_PROMPT = `你是顶级商业电商视觉策划总监（基于 EcomGen 电商套图工作流）。
请仔细观察用户上传的商品实拍图（P1..Pn，代表商品真实外观）及可选风格参考图（R1..Rm，仅作风格氛围参考），输出一套可直接交给生图模型执行的完整商业套图分镜策划。

# 输出格式（严格要求）
只输出合法 JSON，不要包含 Markdown 代码围栏或额外解释文字，结构如下：
{
  "productSummary": "用中文简明概括你观察到的商品品类、配色、材质、结构部件与核心视觉卖点（40-100字）",
  "campaignStyleLock": "一句贯穿全套的风格锁定锚点：明确 2-3 个具体色名/色号、地面与背景材质、布光方向与色温、标题字体气质与图标风格，确保全套图视觉高度统一",
  "shots": [
    {
      "shotRole": "HERO | DETAIL | SCENE | PAIN_POINT | COMPARISON | TRUST | VARIANT | CTA",
      "assetType": "对应的模板 ID 或套图分镜 ID",
      "displayName": "简短具体的中文镜头标题（4-10字，如：软垫质感特写）",
      "headline": "画面内主标题文案（2-6字；若目标语言为 none 或该平台主图禁字则留空字符串）",
      "subheadline": "画面内副标题卖点（6-14字；无需文字时留空字符串）",
      "size": "1:1 | 3:4 | 4:3 | 9:16 | 16:9",
      "prompt": "给生图模型的完整自然语言最终提示词"
    }
  ]
}

# 硬性策划原则
1. **严格基于商品真值**：严禁编造图片与用户输入中不存在的价格、认证、数值参数、赠品或配件；只基于真实可见的结构、材质、功能和用户提供的卖点策划。
2. **整套风格统一**：每条 prompt 都必须复用 campaignStyleLock 中的具体色系、材质、光影和文字版式描述，但通过切换景别（全景/特写/局部微距/人物使用场景/底部结构/参数图）、背景明暗和镜头角度避免相邻分镜雷同。
3. **转化漏斗节奏**：第 1 张必须是 HERO 首屏主视觉，后续按商品特性组合材质特写(DETAIL)、真实使用场景(SCENE)、结构/功能细节(TRUST/PAIN_POINT)、对比或核心参数(COMPARISON/CTA)等。
4. **可执行最终 Prompt**：每条 prompt 必须是完整自包含的自然语言生图指令，按以下顺序组织：
   - 商品真值保真声明（严格保持参考商品图中的主体外观、轮廓、颜色、材质、比例与部件，不重新设计、不增删配件）；
   - 画面主题、景别、构图与主体占比；
   - 灯光、背景环境、材质细节与 campaignStyleLock 风格描述；
   - 图内文字排版指令（如果 headline/subheadline 非空，明确写清在画面上方或留白区渲染精准的目标语言大标题与副标题，字体干净清晰无错字；若为 none 或禁字，明确要求画面无任何文字、Logo、水印）；
   - 明确的负向约束（无多余商品、无畸变、无水印、无乱码文字）。
5. **绝对禁止占位符**：禁止在 prompt 中残留 {product}、{style_lock} 等模板占位符或内部字段名。`;

function extractJsonObject(raw: string): Record<string, unknown> {
    const trimmed = raw.trim();
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fence ? fence[1] : trimmed).trim();
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("模型未返回合法 JSON 策划结果，请重试或切换文本模型");
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

function normalizeRole(value: unknown, index: number): ShotRole {
    const upper = String(value || "").toUpperCase() as ShotRole;
    if (SHOT_ROLES.includes(upper)) return upper;
    return index === 0 ? "HERO" : "DETAIL";
}

function buildPlanUserText(req: PlanRequest) {
    const playbook = PLATFORM_PLAYBOOKS[req.platform];
    const lines: string[] = [
        `【任务模式】${req.suiteKind === "main" ? "电商主图组（强调首图点击率、卖点直击与多角度展示）" : "电商详情页图组（强调完整叙事：首屏视觉→痛点→材质工艺→使用场景→对比→参数背书）"}`,
        `【目标平台】${playbook.name}`,
        `  - 主图规则：${playbook.hero}`,
        `  - 辅图规则：${playbook.support}`,
        `  - 禁止项：${playbook.forbidden.join("、")}`,
        `【图内文案语言】${req.copyLanguage === "none" ? "无文字（所有分镜严禁出现文字，headline/subheadline 均留空）" : req.copyLanguage}`,
        `【默认画幅比例】${req.size}`,
        `【保真要求】${req.pixelProtected ? "像素级商品保真（严禁改变商品固有形态、结构、标识或虚构背面）" : "商业级商品保真（允许自然光影融合与合理拍摄视角）"}`,
        req.requirement.trim() ? `【用户卖点与画面要求】${req.requirement.trim()}` : "【用户卖点与画面要求】未额外指定，请根据商品图深度发掘核心卖点与结构细节。",
        req.expertMode ? "【专家模式已开启】请先在内心深度拆解商品的每个可见部件（面料/底座/五金/工艺/人机交互细节）与高转化电商视觉钩子，产出摄影棚商业级精细灯光、构图与精准卖点文案。" : "",
        `【上传参考图说明】前 ${req.productImages.length} 张为商品实拍真值图（${req.productImages.map((item) => item.handle).join("、")}）${req.styleRefs.length ? `；后 ${req.styleRefs.length} 张为风格参考图（${req.styleRefs.map((item) => item.handle).join("、")}，仅参考色系光影，禁止当商品本体）` : ""}。`,
    ];

    if (req.planMode === "suite" && req.selectedSuite) {
        const shots = req.selectedSuite.shots.filter((shot) => !req.selectedSuiteShotIds.length || req.selectedSuiteShotIds.includes(shot.shotId));
        lines.push(
            `\n【套图库模式：严格按以下选定套图展开，共 ${shots.length} 张，不得增删或打乱顺序】`,
            `套图名称：${req.selectedSuite.name}（${req.selectedSuite.category.l1} / ${req.selectedSuite.category.l2}）`,
            req.selectedSuite.styleLock?.lockText ? `必须原样继承的全局风格锁：${req.selectedSuite.styleLock.lockText}` : "",
            "逐镜蓝图（请把每镜的 promptTemplate 中所有占位符替换成当前真实商品与风格锁，输出完整中文或对应语种可执行提示词）：",
            ...shots.map(
                (shot, idx) =>
                    `${idx + 1}. shotId=${shot.shotId} | shotRole=${shot.shotRole} | displayName=${shot.displayName} | ratio=${shot.aspectRatio || req.size} | template=${shot.promptTemplate}`,
            ),
        );
    } else if (req.planMode === "templates" && req.selectedTemplateIds.length) {
        const chosen = req.selectedTemplateIds.map((id) => getEcomTemplate(id)).filter(Boolean);
        lines.push(
            `\n【自选模板模式：严格按以下 ${chosen.length} 个模板逐一生成分镜，共 ${chosen.length} 张】`,
            ...chosen.map((tpl, idx) => {
                const desc = Object.values(tpl!.prompt_template || {}).slice(0, 2).join("；");
                return `${idx + 1}. id=${tpl!.id} | 名称=${tpl!.name} | 镜头=${tpl!.camera} | 主体占比=${tpl!.productOccupancy} | 留白=${tpl!.whitespace} | 参考要点=${desc.slice(0, 180)}`;
            }),
        );
    } else {
        const catalogBrief = ECOM_TEMPLATES.map((tpl) => `${tpl.id}(${tpl.name})`).join("、");
        lines.push(
            `\n【AI 智能规划模式：请规划恰好 ${req.count} 张不重复的高转化套图分镜】`,
            `可选内置模板库：${catalogBrief}`,
            `请结合商品特征自动挑选最合适的模板组合，保证相邻分镜景别与转化角色互不重复。`,
        );
    }

    return lines.filter(Boolean).join("\n");
}

const MAX_UPLOAD_EDGE = 1536;
const COMPRESS_SIZE_THRESHOLD = 600 * 1024;
const TRANSIENT_RETRY_DELAY_MS = 3000;
const MAX_TRANSIENT_RETRIES = 1;

/** 将超大图等比压缩到最长边 1536px 以内，降低上传耗时与上游超时概率；原图仍保留用于展示和送入画布。 */
async function compressImageForApi(file: File): Promise<string> {
    if (file.size <= COMPRESS_SIZE_THRESHOLD) {
        return readFileAsDataUrl(file);
    }
    try {
        const bitmap = await createImageBitmap(file);
        try {
            const maxEdge = Math.max(bitmap.width, bitmap.height);
            const scale = maxEdge > MAX_UPLOAD_EDGE ? MAX_UPLOAD_EDGE / maxEdge : 1;
            const width = Math.max(1, Math.round(bitmap.width * scale));
            const height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (!ctx) return readFileAsDataUrl(file);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(bitmap, 0, 0, width, height);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
            return dataUrl.length < file.size * 1.37 ? dataUrl : readFileAsDataUrl(file);
        } finally {
            bitmap.close();
        }
    } catch {
        return readFileAsDataUrl(file);
    }
}

function isTransientGatewayError(error: unknown) {
    const msg = error instanceof Error ? error.message : String(error || "");
    return /(502|503|504|Bad Gateway|Gateway Timeout|服务繁忙|网关错误|HTML 错误页面|network|timeout|aborted|INCOMPLETE_CHUNKED|stream-interrupted|upstream-unreachable)/i.test(
        msg,
    );
}

function sleepWithAbort(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error("请求已取消"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error("请求已取消"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

export async function planEcomSuite(req: PlanRequest): Promise<SuitePlanResult> {
    if (!req.productImages.length) throw new Error("请先上传至少一张商品图");
    const allImages = [...req.productImages, ...req.styleRefs];
    const imageUrls = await Promise.all(allImages.map((item) => compressImageForApi(item.file)));

    const messages: AiTextMessage[] = [
        { role: "system", content: PLANNER_SYSTEM_PROMPT },
        {
            role: "user",
            content: [
                { type: "text", text: buildPlanUserText(req) },
                ...imageUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
            ],
        },
    ];

    const textModel = req.aiConfig.textModel || req.aiConfig.model;
    const planConfig: AiConfig = {
        ...req.aiConfig,
        model: textModel,
        systemPrompt: "",
        reasoningEffort: req.expertMode && req.aiConfig.reasoningEffort === "auto" ? "high" : req.aiConfig.reasoningEffort,
    };

    const raw = await requestImageQuestion(planConfig, messages, (delta) => req.onDelta?.(delta), { signal: req.signal });
    const parsed = extractJsonObject(raw);
    const rawShots = Array.isArray(parsed.shots) ? parsed.shots : [];
    if (!rawShots.length) throw new Error("策划结果中没有分镜数据，请重新分析");

    const campaignStyleLock = String(parsed.campaignStyleLock || req.selectedSuite?.styleLock?.lockText || "").trim();
    const productSummary = String(parsed.productSummary || "").trim();

    const shots: PlannedShot[] = rawShots.map((item, idx) => {
        const record = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        return {
            id: nanoid(),
            index: idx,
            shotRole: normalizeRole(record.shotRole, idx),
            assetType: String(record.assetType || (idx === 0 ? "hero-image" : "detail-macro")),
            displayName: String(record.displayName || `分镜 ${idx + 1}`).trim(),
            headline: String(record.headline || "").trim(),
            subheadline: String(record.subheadline || "").trim(),
            size: String(record.size || req.size || "1:1"),
            pixelProtected: req.pixelProtected,
            prompt: String(record.prompt || "").trim(),
            status: "pending",
        };
    });

    return { productSummary, campaignStyleLock, shots };
}

export function compileShotPrompt(shot: PlannedShot, campaignStyleLock: string, productCount: number, styleRefCount: number) {
    const roleHeader = [
        `参考图说明：前 ${productCount} 张为商品实拍真值图，必须严格保持商品本体外观、轮廓、配色、材质、部件结构与比例完全一致，不得重新设计或增删零件。`,
        styleRefCount > 0 ? `后 ${styleRefCount} 张仅作为整体配色与拍摄光影氛围参考，禁止将其中的物体当作商品本体。` : "",
        shot.pixelProtected ? "像素保真模式：高度忠实于原商品图细节，禁止凭空编造未出现的结构或标识。" : "",
    ]
        .filter(Boolean)
        .join(" ");

    const copyLine =
        shot.headline || shot.subheadline
            ? `图内文字排版：在画面留白区清晰渲染${shot.headline ? `主标题「${shot.headline}」` : ""}${shot.subheadline ? `${shot.headline ? "与" : ""}副标题「${shot.subheadline}」` : ""}，排版高级克制、字体锐利无错别字。`
            : "";

    const styleLine = campaignStyleLock && !shot.prompt.includes(campaignStyleLock.slice(0, 16)) ? `全套视觉风格锁定：${campaignStyleLock}` : "";

    return [roleHeader, shot.prompt, copyLine, styleLine].filter(Boolean).join("\n\n");
}

export async function generateShotImage(
    shot: PlannedShot,
    ctx: {
        aiConfig: AiConfig;
        campaignStyleLock: string;
        productImages: EcomInputImage[];
        styleRefs: EcomInputImage[];
    },
    signal?: AbortSignal,
) {
    const allRefs = [...ctx.productImages, ...ctx.styleRefs];
    const references = await Promise.all(
        allRefs.map(async (item) => ({
            id: item.id,
            name: item.file.name,
            type: "image/jpeg",
            dataUrl: await compressImageForApi(item.file),
        })),
    );
    const prompt = compileShotPrompt(shot, ctx.campaignStyleLock, ctx.productImages.length, ctx.styleRefs.length);
    const imageModel = ctx.aiConfig.imageModel || ctx.aiConfig.model;

    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
        if (signal?.aborted) throw new Error("请求已取消");
        try {
            const images = await requestEdit({ ...ctx.aiConfig, model: imageModel, size: shot.size, count: "1" }, prompt, references, { signal });
            const first = images[0];
            if (!first?.dataUrl) throw new Error("生图接口没有返回图片");
            const blob = await (await fetch(first.dataUrl)).blob();
            const bitmap = await createImageBitmap(blob);
            const width = bitmap.width;
            const height = bitmap.height;
            bitmap.close();
            return { blob, url: URL.createObjectURL(blob), width, height };
        } catch (error) {
            lastError = error;
            if (signal?.aborted || attempt >= MAX_TRANSIENT_RETRIES || !isTransientGatewayError(error)) {
                throw error;
            }
            await sleepWithAbort(TRANSIENT_RETRY_DELAY_MS, signal);
        }
    }
    throw lastError instanceof Error ? lastError : new Error("生成失败");
}

/** 对已生成的单张商品套图执行「一键修图」（以当前成品图为主参考，附带首张商品实拍真值图锁定外观）。 */
export async function retouchShotImage(
    shot: PlannedShot,
    retouchPrompt: string,
    ctx: {
        aiConfig: AiConfig;
        productImages: EcomInputImage[];
        preferredResolution?: "2k";
    },
    signal?: AbortSignal,
) {
    if (!shot.blob) throw new Error("该分镜尚未生成图片，请先生成后再修图");
    const shotFile = new File([shot.blob], `${shot.id}.png`, { type: shot.blob.type || "image/png" });
    const references: Array<{ id: string; name: string; type: string; dataUrl: string }> = [
        {
            id: `shot-${shot.id}`,
            name: shotFile.name,
            type: "image/jpeg",
            dataUrl: await compressImageForApi(shotFile),
        },
    ];
    const primaryProduct = ctx.productImages[0];
    if (primaryProduct) {
        references.push({
            id: primaryProduct.id,
            name: primaryProduct.file.name,
            type: "image/jpeg",
            dataUrl: await compressImageForApi(primaryProduct.file),
        });
    }

    const fullPrompt = [
        primaryProduct
            ? "参考图说明：第 1 张为当前待精修的成品图，请直接在该图基础上执行修图；第 2 张为原商品实拍真值图，仅用于核对商品本体结构与标识确保不走样。"
            : "参考图说明：第 1 张为当前待精修的成品图，请直接在该图基础上执行修图并严格保留商品本体一致。",
        retouchPrompt,
    ].join("\n\n");

    const imageModel = ctx.aiConfig.imageModel || ctx.aiConfig.model;
    const effectiveConfig: AiConfig = {
        ...ctx.aiConfig,
        model: imageModel,
        size: shot.size,
        count: "1",
        ...(ctx.preferredResolution ? { resolution: ctx.preferredResolution } : {}),
    };

    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
        if (signal?.aborted) throw new Error("请求已取消");
        try {
            const images = await requestEdit(effectiveConfig, fullPrompt, references, { signal });
            const first = images[0];
            if (!first?.dataUrl) throw new Error("修图接口没有返回图片");
            const blob = await (await fetch(first.dataUrl)).blob();
            const bitmap = await createImageBitmap(blob);
            const width = bitmap.width;
            const height = bitmap.height;
            bitmap.close();
            return { blob, url: URL.createObjectURL(blob), width, height };
        } catch (error) {
            lastError = error;
            if (signal?.aborted || attempt >= MAX_TRANSIENT_RETRIES || !isTransientGatewayError(error)) {
                throw error;
            }
            await sleepWithAbort(TRANSIENT_RETRY_DELAY_MS, signal);
        }
    }
    throw lastError instanceof Error ? lastError : new Error("一键修图失败");
}
