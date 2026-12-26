export type QuickRetouchPresetId = "white-bg" | "hd-enhance" | "remove-text" | "studio-relight" | "scene-upgrade";

export type QuickRetouchPreset = {
    id: QuickRetouchPresetId;
    label: string;
    shortDesc: string;
    prompt: string;
    preferredResolution?: "2k";
};

export const QUICK_RETOUCH_PRESETS: readonly QuickRetouchPreset[] = [
    {
        id: "white-bg",
        label: "一键纯白底",
        shortDesc: "保留商品轮廓与自然微投影，换纯净电商棚拍白底",
        prompt: "将画面主体精准完整保留（严格保持原主体的轮廓、材质、配色、文字标识和比例不变），去除原背景中的所有杂物、多余文字与水印，将背景替换为纯净无瑕的商业棚拍纯白背景（#FFFFFF），在主体底部仅保留极轻微柔和的自然接触投影，主体居中清晰，达到专业电商主图标准。",
    },
    {
        id: "hd-enhance",
        label: "AI 高清修复",
        shortDesc: "保持构图与主体不变，修复模糊噪点并提升材质锐度",
        prompt: "严格保持原图的整体构图、主体形态、配色与排版完全不变，仅进行商业级高清细节修复与画质增强：消除模糊、锯齿、压缩噪点与边缘伪影，让产品材质纹理、高光反光、五金接缝或织物细节更加清晰锐利、自然通透，输出高分辨率商业摄影质感。",
        preferredResolution: "2k",
    },
    {
        id: "remove-text",
        label: "去字去水印",
        shortDesc: "无痕清除画面中的文字、角标、价格标签与水印",
        prompt: "严格保持商品主体和核心视觉画面完整不变，无痕清除图片上所有附加的促销文字、主副标题、角标、价格标签、边框、二维码和水印，并用周围自然一致的背景材质与光影无缝补全清除区域，输出干净纯净的无字底图。",
    },
    {
        id: "studio-relight",
        label: "棚拍提亮",
        shortDesc: "优化曝光层次、色彩通透度与高级商业光影",
        prompt: "保持原图的构图与主体所有细节不变，全面优化画面布光与影调：改善发灰发暗或偏色问题，采用柔和通透的商业棚拍主光加细腻轮廓光，提升主体材质质感与明暗立体层次，让整体色彩干净高级、对比自然舒适。",
    },
    {
        id: "scene-upgrade",
        label: "换高级场景",
        shortDesc: "锁定主体外观不变，替换为极简高级商业摄影场景",
        prompt: "严格保持原商品主体的外形、结构、配色、Logo 与细节像素级一致，将原背景替换为高级克制的商业静物摄影场景（浅色洞石/微水泥质感台面、柔和自然窗光斜射、干净舒朗的背景留白与自然真实阴影），突出产品高级质感与视觉焦点。",
    },
];

export function getQuickRetouchPreset(id: QuickRetouchPresetId): QuickRetouchPreset | undefined {
    return QUICK_RETOUCH_PRESETS.find((item) => item.id === id);
}

export function buildCustomRetouchPrompt(instruction: string): string {
    const clean = instruction.trim();
    return `严格保持原图主体轮廓、核心结构与关键细节一致，按以下具体修图要求进行自然无痕的商业级精修：${clean}`;
}
