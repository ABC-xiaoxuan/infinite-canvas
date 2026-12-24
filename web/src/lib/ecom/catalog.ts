// 模板与平台规范移植自 linbei0/EcomGen (MIT License)
import templatesManifest from "@/lib/ecom/templates-manifest";

export type ShotRole = "HERO" | "PAIN_POINT" | "COMPARISON" | "SCENE" | "DETAIL" | "TRUST" | "VARIANT" | "CTA";
export type PlatformId = "AUTO" | "TAOBAO" | "JD" | "PDD" | "DOUYIN" | "AMAZON" | "SHOPIFY";
export type SuiteKind = "main" | "detail";
export type PlanMode = "ai" | "templates" | "suite";

export type EcomTemplate = {
    id: string;
    name: string;
    keywords: string[];
    prompt_template: Record<string, string>;
    defaults: Record<string, string>;
    category_tips: Record<string, string>;
    anti_ai_tips: string;
    defaultSize: string;
    productOccupancy: string;
    whitespace: string;
    camera: string;
};

const EXECUTION_PROFILES: Record<string, { defaultSize: string; productOccupancy: string; whitespace: string; camera: string }> = {
    "hero-image": { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "slight 3/4 full-product angle" },
    "lifestyle-scene": { defaultSize: "1:1", productOccupancy: "20-25%", whitespace: "at least 50%", camera: "high 45-degree environmental view" },
    "flat-lay": { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "90-degree overhead" },
    "detail-macro": { defaultSize: "1:1", productOccupancy: "55-60%", whitespace: "at least 45%", camera: "extreme close-up macro" },
    "poster-banner": { defaultSize: "1:1", productOccupancy: "25-30%", whitespace: "at least 45%", camera: "asymmetric campaign composition" },
    "social-media": { defaultSize: "1:1", productOccupancy: "40%", whitespace: "at least 45%", camera: "casual handheld framing" },
    "ugc-style": { defaultSize: "1:1", productOccupancy: "40%", whitespace: "at least 45%", camera: "imperfect smartphone snapshot" },
    "model-showcase": { defaultSize: "3:4", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "full or medium human-centered framing" },
    "before-after": { defaultSize: "1:1", productOccupancy: "25-30%", whitespace: "at least 45%", camera: "split-screen comparison composition" },
    packaging: { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "three-quarter tabletop still life" },
    infographic: { defaultSize: "3:4", productOccupancy: "25-30%", whitespace: "at least 50%", camera: "left-product right-information composition" },
    "creative-concept": { defaultSize: "1:1", productOccupancy: "20-25%", whitespace: "at least 50%", camera: "dramatic conceptual perspective" },
    "size-spec": { defaultSize: "3:4", productOccupancy: "25-30%", whitespace: "at least 50%", camera: "orthographic or clear side profile" },
    "multi-product": { defaultSize: "1:1", productOccupancy: "60-70%", whitespace: "at least 35%", camera: "clean frontal product lineup" },
    livestream: { defaultSize: "1:1", productOccupancy: "40%", whitespace: "at least 45%", camera: "wide livestream set view" },
    "try-on-virtual": { defaultSize: "3:4", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "full-body or torso crop" },
    "exploded-view": { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "orthographic exploded arrangement" },
    "ghost-mannequin": { defaultSize: "3:4", productOccupancy: "45-50%", whitespace: "at least 45%", camera: "front three-quarter apparel form" },
    "multi-angle-grid": { defaultSize: "1:1", productOccupancy: "60-70%", whitespace: "at least 30%", camera: "front, side, rear and macro grid" },
    "magazine-editorial": { defaultSize: "3:4", productOccupancy: "20-25%", whitespace: "at least 50%", camera: "editorial low-angle composition" },
    "seasonal-campaign": { defaultSize: "1:1", productOccupancy: "25-30%", whitespace: "at least 50%", camera: "environmental campaign composition" },
    "luxury-atmospherics": { defaultSize: "1:1", productOccupancy: "20-25%", whitespace: "at least 50%", camera: "dramatic side-lit hero view" },
    "device-mockup": { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "clean device perspective" },
    storefront: { defaultSize: "1:1", productOccupancy: "20-25%", whitespace: "at least 50%", camera: "wide store interior view" },
    "sports-campaign": { defaultSize: "1:1", productOccupancy: "25-30%", whitespace: "at least 50%", camera: "dynamic low-angle action frame" },
};

type RawManifest = { templates: Array<{ data: Omit<EcomTemplate, "defaultSize" | "productOccupancy" | "whitespace" | "camera"> }> };

export const ECOM_TEMPLATES: readonly EcomTemplate[] = (templatesManifest as unknown as RawManifest).templates.map(({ data }) => {
    const profile = EXECUTION_PROFILES[data.id] || { defaultSize: "1:1", productOccupancy: "35-40%", whitespace: "at least 45%", camera: "clean commercial angle" };
    return { ...data, ...profile };
});

export function getEcomTemplate(id: string) {
    return ECOM_TEMPLATES.find((item) => item.id === id);
}

export const SHOT_ROLE_META: Record<ShotRole, { label: string; color: string }> = {
    HERO: { label: "首屏主图", color: "gold" },
    PAIN_POINT: { label: "痛点解决", color: "volcano" },
    COMPARISON: { label: "对比升级", color: "magenta" },
    SCENE: { label: "使用场景", color: "green" },
    DETAIL: { label: "材质细节", color: "blue" },
    TRUST: { label: "工艺背书", color: "cyan" },
    VARIANT: { label: "规格矩阵", color: "purple" },
    CTA: { label: "核心参数", color: "orange" },
};

export const SHOT_ROLES: ShotRole[] = ["HERO", "DETAIL", "SCENE", "PAIN_POINT", "COMPARISON", "TRUST", "VARIANT", "CTA"];

export type PlatformPlaybook = {
    id: PlatformId;
    name: string;
    hero: string;
    support: string;
    forbidden: string[];
};

export const PLATFORM_PLAYBOOKS: Record<PlatformId, PlatformPlaybook> = {
    AUTO: {
        id: "AUTO",
        name: "智能匹配",
        hero: "根据商品品类自动选择高转化主视觉风格，主体突出清晰，标题层级利落。",
        support: "按首屏主视觉 → 核心卖点/材质细节 → 真实使用场景 → 结构工艺 → 参数卖点依次展开，每张只聚焦 1 个卖点。",
        forbidden: ["未核验价格", "虚假认证", "极限词", "杂乱水印"],
    },
    TAOBAO: {
        id: "TAOBAO",
        name: "淘宝 / 天猫",
        hero: "干净浅底或质感场景底，主体占 70-85%，缩略图一眼识别商品，可搭配简洁主副标题。",
        support: "后续帧各自只讲一个卖点、材质或简洁场景，不要每张都做成促销牛皮癣海报。",
        forbidden: ["极限词", "大面积促销字", "未核验价格", "假认证", "无关 Logo"],
    },
    JD: {
        id: "JD",
        name: "京东",
        hero: "纯白 #FFFFFF 或极简质感棚拍，商品居中约 80%，不拼接，清晰克制。",
        support: "辅图偏规格、材质和工艺细节，再给场景；少促销感，多可核对质感。",
        forbidden: ["诱导点击", "拼接主图", "未核验价格", "假认证", "无关 Logo"],
    },
    PDD: {
        id: "PDD",
        name: "拼多多",
        hero: "高对比纯色或干净浅底，主体巨大（≥70%，宁大勿小），卖点一眼看懂。",
        support: "画面直接聚焦核心卖点与对比，减少杂志风大留白。",
        forbidden: ["极限词", "杂乱装饰", "未核验价格", "假认证", "无关 Logo"],
    },
    DOUYIN: {
        id: "DOUYIN",
        name: "抖音电商",
        hero: "生活场景优先于纯白底，中心主体明确、色块对比强，适合信息流一眼停留。",
        support: "按商品卡与真实使用感来构图，突出人/物互动和直观痛点解决。",
        forbidden: ["二维码", "他平台标识", "大面积牛皮癣", "未核验价格"],
    },
    AMAZON: {
        id: "AMAZON",
        name: "亚马逊 (Amazon)",
        hero: "首张主图必须纯白 #FFFFFF，商品占 ≥85%，严禁任何文字、徽章、边框和无关道具。",
        support: "卖点标注、细节特写、对比图和场景图全部放在辅图，只写基于图片与输入的真实特征。",
        forbidden: ["主图文字", "主图 Logo", "水印", "边框", "未包含配件", "未核验认证"],
    },
    SHOPIFY: {
        id: "SHOPIFY",
        name: "独立站 (Shopify)",
        hero: "干净统一的品牌底色与高级光影，集合页缩略图辨识度高，留白克制。",
        support: "第 2 张起展示生活场景、材质细节与尺度比例，整套背景与裁切高度统一。",
        forbidden: ["促销牛皮癣", "未核验价格", "假认证", "每张随意换风格"],
    },
};

export const LANGUAGE_OPTIONS = [
    { value: "zh-Hans", label: "中文（简体）" },
    { value: "zh-Hant", label: "中文（繁體）" },
    { value: "en-US", label: "English" },
    { value: "ja-JP", label: "日本語" },
    { value: "ko-KR", label: "한국어" },
    { value: "none", label: "无图内文字（纯视觉图）" },
] as const;

export const RATIO_OPTIONS = [
    { value: "1:1", label: "1:1 · 方图（主图常用）", shortLabel: "1:1 方图" },
    { value: "3:4", label: "3:4 · 竖版电商主图", shortLabel: "3:4 竖版" },
    { value: "4:3", label: "4:3 · 横版展示", shortLabel: "4:3 横版" },
    { value: "9:16", label: "9:16 · 竖屏详情 / 信息流", shortLabel: "9:16 竖屏" },
    { value: "16:9", label: "16:9 · 横屏 Banner", shortLabel: "16:9 横屏" },
] as const;
