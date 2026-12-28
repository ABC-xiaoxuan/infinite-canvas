// 婚纱照导演分镜策划、多平台提示词适配与生图调用（移植改编自 wenyachen/ai-wedding-photo-skill，MIT License）
import { nanoid } from "nanoid";

import { requestEdit, requestImageQuestion, type AiTextMessage } from "@/services/api/image";
import type { AiConfig } from "@/stores/use-config-store";
import { getWeddingStyle, type WeddingFrameTemplate, type WeddingShotCategory, type WeddingStyle, type WeddingStyleId } from "./styles";

export type WeddingSubjectMode = "couple" | "solo";
export type WeddingPlanMode = "builtin" | "ai";
export type WeddingPromptPlatform = "builtin" | "nano-banana" | "openai" | "jimeng" | "doubao" | "midjourney";

export type WeddingRefImage = {
    id: string;
    role: "personA" | "personB" | "pet";
    label: string;
    file: File;
    url: string;
};

export type PlannedWeddingFrameStatus = "pending" | "running" | "success" | "failed";

export type PlannedWeddingFrame = {
    id: string;
    index: number;
    storyBeat: string;
    shotCategory: WeddingShotCategory;
    shotSizeLabel: string;
    composition: string;
    action: string;
    expression: string;
    camera: string;
    location: string;
    isMoving: boolean;
    directCameraGaze: boolean;
    soloSubject?: "personA" | "personB";
    size: string;
    prompt: string;
    status: PlannedWeddingFrameStatus;
    blob?: Blob;
    url?: string;
    width?: number;
    height?: number;
    error?: string;
};

export type WeddingDiversityReport = {
    total: number;
    wideCount: number;
    mediumCount: number;
    closeupCount: number;
    detailCount: number;
    movingCount: number;
    directGazeCount: number;
    passed: boolean;
    warnings: string[];
};

const MAX_REF_EDGE = 1536;
const MAX_TRANSIENT_RETRIES = 1;
const TRANSIENT_RETRY_DELAY_MS = 1800;

function isTransientGatewayError(error: unknown) {
    const msg = error instanceof Error ? error.message : String(error || "");
    return /\b(502|503|504)\b|网关错误|服务繁忙|Failed to fetch|network|ECONNRESET|ETIMEDOUT/i.test(msg);
}

function sleepWithAbort(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error("请求已取消"));
            return;
        }
        const timer = window.setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            window.clearTimeout(timer);
            reject(new Error("请求已取消"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

async function compressPortraitForApi(file: File | Blob, maxEdge = MAX_REF_EDGE, quality = 0.9): Promise<string> {
    const bitmap = await createImageBitmap(file);
    try {
        const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("无法创建图片画布");
        ctx.drawImage(bitmap, 0, 0, width, height);
        return canvas.toDataURL("image/jpeg", quality);
    } finally {
        bitmap.close();
    }
}

export function buildIdentityPrefix(params: {
    subjectMode: WeddingSubjectMode;
    hasPersonA: boolean;
    hasPersonB: boolean;
    hasPet: boolean;
    soloSubject?: "personA" | "personB";
}): string {
    const refParts: string[] = [];
    let refIdx = 1;
    if (params.hasPersonA) {
        refParts.push(`参考图 ${refIdx} 为人物 A（新娘/主角一）`);
        refIdx += 1;
    }
    if (params.subjectMode === "couple" && params.hasPersonB) {
        refParts.push(`参考图 ${refIdx} 为人物 B（新郎/主角二）`);
        refIdx += 1;
    }
    if (params.hasPet) {
        refParts.push(`参考图 ${refIdx} 为家庭宠物`);
    }

    const identityRule =
        "严格将上传照片仅作为人物/宠物真实身份参考（不是风格参考）：必须忠实保留每个人的种族特征、年龄段、五官骨骼结构、眼镜、发型、真实肤色与辨识细节" +
        (params.hasPet ? "，以及宠物的品种、毛色与花纹分布" : "") +
        "；保留自然真实皮肤质感，严禁自动瘦脸、过度磨皮美白、幼态化降龄或身材变形。";

    const subjectNote =
        params.subjectMode === "solo"
            ? "本帧为单人婚纱写真，画面仅出现人物 A（如有宠物可自然同框）。"
            : params.soloSubject === "personA"
              ? "本帧为单人艺术独照，画面仅突出人物 A（保持其余规则一致）。"
              : params.soloSubject === "personB"
                ? "本帧为单人艺术独照，画面仅突出人物 B（如有宠物可自然同框）。"
                : params.hasPet
                  ? "本帧为双人与宠物共同出镜的家庭婚纱照，严禁凭空增加多余路人或改变人物数量。"
                  : "本帧为双人婚纱照，严禁凭空增加额外人物或重复人脸。";

    return [refParts.length ? `参考图顺序：${refParts.join("，")}。` : "", identityRule, subjectNote].filter(Boolean).join("");
}

function buildFramePrompt(params: {
    style: WeddingStyle;
    tpl: WeddingFrameTemplate;
    subjectMode: WeddingSubjectMode;
    hasPersonA: boolean;
    hasPersonB: boolean;
    hasPet: boolean;
    customNotes: string;
}): string {
    const { style, tpl, customNotes } = params;
    const identity = buildIdentityPrefix({
        subjectMode: params.subjectMode,
        hasPersonA: params.hasPersonA,
        hasPersonB: params.hasPersonB,
        hasPet: params.hasPet,
        soloSubject: tpl.soloSubject,
    });
    const paletteLine = style.palette.map((c) => `${c.name}(${c.hex})`).join("、");
    return [
        identity,
        `单帧独立婚纱摄影（严禁拼成多宫格或拼贴图）。风格定位：${style.name}（${style.enName}），整体情绪：${style.mood}。`,
        `本帧故事节点「${tpl.storyBeat}」｜景别：${tpl.shotSizeLabel}｜构图：${tpl.composition}。`,
        `具体动作与互动：${tpl.action}。情绪与视线：${tpl.expression}。`,
        `拍摄环境：${tpl.location}。服装造型：${style.wardrobe}。`,
        `光线与色彩：${style.light}；主色调参考：${paletteLine}。镜头语言：${tpl.camera}；${style.cameraLanguage}。`,
        customNotes.trim() ? `用户额外定制要求：${customNotes.trim()}。` : "",
        `严格避坑：避免${style.avoid}；避免手指畸形、画面穿帮、塑料磨皮感与多余文字水印。`,
    ]
        .filter(Boolean)
        .join("\n");
}

/** 极速生成内置导演级 6~9 镜分镜表（严格遵循 ai-wedding-photo-skill 多样性规则） */
export function buildBuiltinWeddingFrames(params: {
    styleId: WeddingStyleId;
    subjectMode: WeddingSubjectMode;
    count: number;
    size: string;
    hasPersonA: boolean;
    hasPersonB: boolean;
    hasPet: boolean;
    customNotes: string;
}): PlannedWeddingFrame[] {
    const style = getWeddingStyle(params.styleId);
    const targetCount = Math.max(1, Math.min(9, params.count));
    // 按比例挑选最具代表性的多样化序列（确保前 6 张也覆盖大景、中景、特写、细节与动态）
    const orderedIndices = [0, 1, 4, 2, 6, 8, 3, 5, 7];
    const pickedTemplates = orderedIndices
        .slice(0, targetCount)
        .sort((a, b) => a - b)
        .map((idx) => style.frames[idx])
        .filter(Boolean);

    return pickedTemplates.map((tpl, index) => ({
        id: nanoid(),
        index,
        storyBeat: tpl.storyBeat,
        shotCategory: tpl.shotCategory,
        shotSizeLabel: tpl.shotSizeLabel,
        composition: tpl.composition,
        action: tpl.action,
        expression: tpl.expression,
        camera: tpl.camera,
        location: tpl.location,
        isMoving: tpl.isMoving,
        directCameraGaze: tpl.directCameraGaze,
        soloSubject: tpl.soloSubject,
        size: params.size,
        prompt: buildFramePrompt({
            style,
            tpl,
            subjectMode: params.subjectMode,
            hasPersonA: params.hasPersonA,
            hasPersonB: params.hasPersonB,
            hasPet: params.hasPet,
            customNotes: params.customNotes,
        }),
        status: "pending",
    }));
}

/** 根据 ai-wedding-photo-skill 的多样性配额自动体检当前分镜表 */
export function computeDiversityReport(frames: PlannedWeddingFrame[]): WeddingDiversityReport {
    const wideCount = frames.filter((f) => f.shotCategory === "wide").length;
    const mediumCount = frames.filter((f) => f.shotCategory === "medium").length;
    const closeupCount = frames.filter((f) => f.shotCategory === "closeup").length;
    const detailCount = frames.filter((f) => f.shotCategory === "detail").length;
    const movingCount = frames.filter((f) => f.isMoving).length;
    const directGazeCount = frames.filter((f) => f.directCameraGaze).length;

    const warnings: string[] = [];
    if (frames.length >= 6) {
        if (wideCount < 2) warnings.push("建议至少保留 2 张环境大景/全身照");
        if (mediumCount < 2) warnings.push("建议至少保留 2 张中景互动照");
        if (closeupCount < 1) warnings.push("建议至少保留 1~2 张亲密特写");
        if (detailCount < 1) warnings.push("建议至少保留 1 张戒指/头纱/牵手细节照");
        if (movingCount < 3) warnings.push("建议至少保留 3 张动态抓拍，避免全套静态摆拍");
        if (directGazeCount > 2) warnings.push(`直视镜头已达 ${directGazeCount} 张，建议不超过 2 张更自然`);
    }

    return {
        total: frames.length,
        wideCount,
        mediumCount,
        closeupCount,
        detailCount,
        movingCount,
        directGazeCount,
        passed: warnings.length === 0,
        warnings,
    };
}

const WEDDING_DIRECTOR_SYSTEM_PROMPT = `你是顶级 AI 婚纱摄影艺术总监（严格遵循 ai-wedding-photo-skill 导演规范）。
你的任务是根据选定的婚纱风格、用户上传的人物/宠物参考图以及定制要求，规划一套高度差异化、拒绝雷同站姿的 6~9 镜婚纱摄影分镜表，并为每一帧写出完整、独立、可直接生图的中文提示词。

硬性导演规则：
1. 严禁出现 3 张以上相似站姿或同一面平墙反复换手势。
2. 6~9 张套图内必须涵盖：至少 2 张环境大景/全身(wide)、至少 2 张中景互动(medium)、至少 2 张亲密特写(closeup)、至少 1 张戒指/头纱/牵手等细节视角(detail)、至少 3 张动态抓拍(isMoving=true)，且直视镜头(directCameraGaze=true)不超过 2 张。
3. 每一帧必须有可拍摄的具体动作与真实情绪反应，严禁写“自然摆拍”“亲密互动”这种空泛词。
4. 每一帧 prompt 必须是独立的单张照片指令（严禁请求生成拼图或九宫格），开头必须包含人像身份保真要求（保留真实五官、眼镜、发型、肤色、年龄段，不瘦脸不磨皮不降龄）。

严格仅输出一个合法 JSON 对象（不要用 markdown 围栏包裹之外的多余解释），结构如下：
{
  "brief": "两句话总结这套婚纱照的视觉叙事与统一质感",
  "frames": [
    {
      "storyBeat": "故事节点短标题（4~10字）",
      "shotCategory": "wide | medium | closeup | detail",
      "shotSizeLabel": "如：环境全景 / 动态中景 / 亲密特写 / 细节微距",
      "composition": "具体构图与前景层次",
      "action": "具体可执行的肢体动作",
      "expression": "具体情绪与视线方向",
      "camera": "焦段与机位高度",
      "location": "本帧具体场景与道具",
      "isMoving": true,
      "directCameraGaze": false,
      "prompt": "完整独立的单帧中文生图提示词"
    }
  ]
}`;

function extractJsonObject(raw: string): string {
    const trimmed = raw.trim();
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fence ? fence[1].trim() : trimmed;
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) return body.slice(start, end + 1);
    return body;
}

/** 调用站内文本/多模态模型结合真人参考图生成个性化导演分镜 */
export async function planWeddingFramesWithAI(
    params: {
        aiConfig: AiConfig;
        styleId: WeddingStyleId;
        subjectMode: WeddingSubjectMode;
        count: number;
        size: string;
        refs: WeddingRefImage[];
        customNotes: string;
    },
    onDelta?: (text: string) => void,
    signal?: AbortSignal,
): Promise<{ brief: string; frames: PlannedWeddingFrame[] }> {
    const style = getWeddingStyle(params.styleId);
    const targetCount = Math.max(1, Math.min(9, params.count));
    const hasPersonA = params.refs.some((r) => r.role === "personA");
    const hasPersonB = params.refs.some((r) => r.role === "personB");
    const hasPet = params.refs.some((r) => r.role === "pet");

    const refDataUrls = await Promise.all(params.refs.map((ref) => compressPortraitForApi(ref.file, 1024, 0.85)));
    const textModel = params.aiConfig.textModel || params.aiConfig.model;
    const paletteText = style.palette.map((c) => `${c.name}(${c.hex})`).join("、");

    const userPrompt = [
        `请为以下婚纱照拍摄规划 ${targetCount} 张完全不重复的导演分镜（画幅比例 ${params.size}）：`,
        `- 选定风格：${style.name}（${style.enName}）`,
        `- 风格情绪：${style.mood}`,
        `- 典型场景：${style.setting}`,
        `- 推荐色板：${paletteText}`,
        `- 光线特点：${style.light}`,
        `- 服装方向：${style.wardrobe}`,
        `- 镜头语言：${style.cameraLanguage}`,
        `- 严格避坑：${style.avoid}`,
        `- 主体构成：${params.subjectMode === "solo" ? "单人婚纱" : "双人婚纱"}${hasPet ? " + 家庭宠物同框" : ""}`,
        `- 已上传参考图顺序：${params.refs.map((r, i) => `图${i + 1}=${r.label}`).join("，") || "暂未上传参考图（先出通用方案）"}`,
        params.customNotes.trim() ? `- 用户额外定制要求：${params.customNotes.trim()}` : "",
        `请结合上传照片里人物的真实发型、气质、眼镜等特征（如有）写出更贴合的造型与互动，输出严格 JSON。`,
    ]
        .filter(Boolean)
        .join("\n");

    let accumulated = "";
    const messages: AiTextMessage[] = [
        { role: "system", content: WEDDING_DIRECTOR_SYSTEM_PROMPT },
        {
            role: "user",
            content: [
                { type: "text", text: userPrompt },
                ...refDataUrls.map((url) => ({ type: "image_url" as const, image_url: { url } })),
            ],
        },
    ];

    const planConfig: AiConfig = {
        ...params.aiConfig,
        model: textModel,
        textModel,
        systemPrompt: "",
    };

    const rawText = await requestImageQuestion(
        planConfig,
        messages,
        (delta) => {
            accumulated += delta;
            onDelta?.(accumulated);
        },
        { signal },
    );

    const parsed = JSON.parse(extractJsonObject(rawText || accumulated)) as {
        brief?: string;
        frames?: Array<Partial<PlannedWeddingFrame>>;
    };

    const rawFrames = Array.isArray(parsed.frames) ? parsed.frames.slice(0, targetCount) : [];
    if (!rawFrames.length) {
        throw new Error("导演策划未返回有效分镜，请重试或改用内置大师剧本");
    }

    const identityPrefix = buildIdentityPrefix({
        subjectMode: params.subjectMode,
        hasPersonA,
        hasPersonB,
        hasPet,
    });

    const frames: PlannedWeddingFrame[] = rawFrames.map((item, idx) => {
        const cat: WeddingShotCategory =
            item.shotCategory === "wide" || item.shotCategory === "medium" || item.shotCategory === "closeup" || item.shotCategory === "detail"
                ? item.shotCategory
                : idx % 4 === 0
                  ? "wide"
                  : idx % 4 === 1
                    ? "medium"
                    : idx % 4 === 2
                      ? "closeup"
                      : "detail";
        const basePrompt = (item.prompt || "").trim();
        const prompt = basePrompt.includes("参考图") || basePrompt.includes("五官") ? basePrompt : `${identityPrefix}\n${basePrompt}`;
        return {
            id: nanoid(),
            index: idx,
            storyBeat: item.storyBeat?.trim() || `第 ${idx + 1} 镜`,
            shotCategory: cat,
            shotSizeLabel: item.shotSizeLabel?.trim() || (cat === "wide" ? "环境全景" : cat === "medium" ? "中景互动" : cat === "closeup" ? "亲密特写" : "细节特写"),
            composition: item.composition?.trim() || "自然电影感构图",
            action: item.action?.trim() || "自然互动",
            expression: item.expression?.trim() || "柔和真实笑意",
            camera: item.camera?.trim() || "35mm/50mm 自然光人像",
            location: item.location?.trim() || style.setting,
            isMoving: Boolean(item.isMoving),
            directCameraGaze: Boolean(item.directCameraGaze),
            size: params.size,
            prompt,
            status: "pending",
        };
    });

    return {
        brief: parsed.brief?.trim() || `${style.name} · 共 ${frames.length} 镜个性化婚纱分镜方案`,
        frames,
    };
}

/** 适配外部平台提示词（遵循 ai-wedding-photo-skill references/model-adapters.md） */
export function adaptWeddingPromptForPlatform(
    frame: PlannedWeddingFrame,
    style: WeddingStyle,
    platform: WeddingPromptPlatform,
): string {
    if (platform === "builtin") return frame.prompt;
    if (platform === "midjourney") {
        return [
            `[Attach portrait references] ${style.enName} wedding photography, single frame, ${frame.storyBeat}, ${frame.shotSizeLabel}, ${frame.composition}, ${frame.action}, ${frame.expression}, ${frame.location}, ${style.wardrobe}, ${style.light}, ${frame.camera}, authentic natural skin texture, true facial structure preserved`,
            `--ar ${frame.size} --stylize 150 --chaos 5 --no collage, grid, extra people, plastic skin, face slimming, text, watermark`,
        ].join(" ");
    }
    if (platform === "openai") {
        return [
            `Using the uploaded reference portraits, create ONE standalone wedding photograph (${frame.size}).`,
            `Strictly preserve each subject's facial structure, ethnicity, age range, glasses, hairstyle, natural skin tone, and pet markings (if present). Do not slim faces, whiten skin, or alter body proportions.`,
            `Style: ${style.name} (${style.enName}) — ${style.mood}.`,
            `Story beat & framing: ${frame.storyBeat} | ${frame.shotSizeLabel} | ${frame.composition}.`,
            `Concrete action & expression: ${frame.action}. ${frame.expression}.`,
            `Setting, wardrobe & light: ${frame.location}; ${style.wardrobe}; ${style.light}; ${frame.camera}.`,
            `Avoid: ${style.avoid}, collage/grid layout, extra people, deformed hands, text or watermarks.`,
        ].join("\n");
    }
    if (platform === "nano-banana") {
        return [
            `请严格依据上传的人物/宠物参考图顺序生成单张婚纱照（比例 ${frame.size}，仅输出这一张，不要拼图）：`,
            frame.prompt,
            `直接约束：不要改变两人的真实五官骨骼、眼镜、发型、年龄感与肤色；不要自动瘦脸磨皮；不要生成额外人物、文字水印或手指畸形。`,
        ].join("\n");
    }
    if (platform === "jimeng") {
        return `【即梦单张婚纱提示词｜比例 ${frame.size}】\n严格保持上传参考图中人物五官、发型与气质高度一致，不瘦脸不磨皮。${style.name}风格，${frame.shotSizeLabel}，${frame.composition}。画面动作：${frame.action}；表情神态：${frame.expression}。场景与服装：${frame.location}，${style.wardrobe}。光线质感：${style.light}，${frame.camera}，真实电影胶片人像皮肤纹理，单帧完整成片，无拼图无水印。`;
    }
    // doubao
    return `【豆包单张婚纱提示词｜比例 ${frame.size}】\n上传照片仅作为人物与宠物真实身份参考，请完整保留面部骨骼结构、眼镜、发型、自然肤色和年龄感，禁止过度美颜瘦脸。拍摄主题为「${style.name} · ${frame.storyBeat}」，景别为${frame.shotSizeLabel}（${frame.composition}），具体动作为：${frame.action}，神态表现为：${frame.expression}。环境在${frame.location}，服装为${style.wardrobe}，光线采用${style.light}与${frame.camera}。请只生成这一张完整照片，不要拼成多格，不要出现多余人物或文字。`;
}

/** 生成单帧婚纱照 */
export async function generateWeddingFrameImage(
    frame: PlannedWeddingFrame,
    ctx: {
        aiConfig: AiConfig;
        refs: WeddingRefImage[];
    },
    signal?: AbortSignal,
) {
    const references = await Promise.all(
        ctx.refs.map(async (item) => ({
            id: item.id,
            name: `${item.label}.jpg`,
            type: "image/jpeg",
            dataUrl: await compressPortraitForApi(item.file),
        })),
    );
    const imageModel = ctx.aiConfig.imageModel || ctx.aiConfig.model;
    const effectiveConfig: AiConfig = {
        ...ctx.aiConfig,
        model: imageModel,
        size: frame.size,
        count: "1",
    };

    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
        if (signal?.aborted) throw new Error("请求已取消");
        try {
            const images = await requestEdit(effectiveConfig, frame.prompt, references, { signal });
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
    throw lastError instanceof Error ? lastError : new Error("婚纱照生成失败");
}

/** 对已生成的单张婚纱照执行「一键修图」（锁定当前成片 + 附带原始人像确保五官不走样） */
export async function retouchWeddingFrameImage(
    frame: PlannedWeddingFrame,
    retouchPrompt: string,
    ctx: {
        aiConfig: AiConfig;
        refs: WeddingRefImage[];
        preferredResolution?: "2k";
    },
    signal?: AbortSignal,
) {
    if (!frame.blob) throw new Error("该分镜尚未生成图片");
    const shotFile = new File([frame.blob], `${frame.id}.png`, { type: frame.blob.type || "image/png" });
    const references: Array<{ id: string; name: string; type: string; dataUrl: string }> = [
        {
            id: `wedding-shot-${frame.id}`,
            name: shotFile.name,
            type: "image/jpeg",
            dataUrl: await compressPortraitForApi(shotFile),
        },
        ...(await Promise.all(
            ctx.refs.slice(0, 2).map(async (ref) => ({
                id: ref.id,
                name: `${ref.label}.jpg`,
                type: "image/jpeg",
                dataUrl: await compressPortraitForApi(ref.file, 1024, 0.85),
            })),
        )),
    ];

    const fullPrompt = [
        "参考图说明：第 1 张为当前待精修的婚纱照成片，请直接在该图基础上执行精修；后续参考图用于核对人物真实五官与自然肤质确保修图后不走样、不假面。",
        retouchPrompt,
    ].join("\n\n");

    const imageModel = ctx.aiConfig.imageModel || ctx.aiConfig.model;
    const effectiveConfig: AiConfig = {
        ...ctx.aiConfig,
        model: imageModel,
        size: frame.size,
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
