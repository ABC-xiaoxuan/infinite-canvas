/** 0~1 归一化矩形，相对画板/图片尺寸。 */
export type NormRect = { x: number; y: number; w: number; h: number };
export type Box = { x: number; y: number; w: number; h: number };

export type TextStyle = {
    fontFamily: string;
    fontWeight: string;
    color: string;
    maxFontSize: number;
    minFontSize: number;
    align: "left" | "center" | "right";
    strokeColor?: string;
    strokeWidth?: number;
};

export type FitResult = { ok: true; fontSize: number; letterSpacing: number } | { ok: false; fontSize: number; letterSpacing: number };

type Measure = (text: string, fontSize: number, letterSpacing: number) => number;

/** 单行自适应：从最大字号逐步缩小，到最小字号仍放不下再收紧字间距，仍不行则返回失败。 */
export function fitSingleLine(text: string, boxWidth: number, style: Pick<TextStyle, "maxFontSize" | "minFontSize">, measure: Measure): FitResult {
    for (let size = style.maxFontSize; size >= style.minFontSize; size -= 1) {
        if (measure(text, size, 0) <= boxWidth) return { ok: true, fontSize: size, letterSpacing: 0 };
    }
    const size = style.minFontSize;
    for (const spacing of [-0.02, -0.04, -0.06]) {
        if (measure(text, size, spacing * size) <= boxWidth) return { ok: true, fontSize: size, letterSpacing: spacing * size };
    }
    return { ok: false, fontSize: size, letterSpacing: -0.06 * size };
}

/** WCAG 相对亮度。 */
export function relativeLuminance(r: number, g: number, b: number) {
    const channel = (value: number) => {
        const v = value / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: [number, number, number], b: [number, number, number]) {
    const la = relativeLuminance(...a);
    const lb = relativeLuminance(...b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function parseHexColor(hex: string): [number, number, number] {
    const value = hex.replace("#", "");
    const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value.padEnd(6, "0");
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

/** 近白背景上的主体外接框。白色商品与背景难区分时可能偏小，结果仅作参考。 */
export function detectSubjectBox(data: Uint8ClampedArray, width: number, height: number, threshold = 238): Box | null {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            if (data[i + 3] < 16) continue;
            if (data[i] >= threshold && data[i + 1] >= threshold && data[i + 2] >= threshold) continue;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
        }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** 把源尺寸等比放进目标框（contain），不拉伸、不裁切。 */
export function containBox(srcW: number, srcH: number, target: Box, align: "center" | "bottom" = "center"): Box {
    const scale = Math.min(target.w / srcW, target.h / srcH);
    const w = srcW * scale;
    const h = srcH * scale;
    return { x: target.x + (target.w - w) / 2, y: align === "bottom" ? target.y + target.h - h : target.y + (target.h - h) / 2, w, h };
}

export function toBox(rect: NormRect, width: number, height: number): Box {
    return { x: rect.x * width, y: rect.y * height, w: rect.w * width, h: rect.h * height };
}

export function boxesOverlap(a: Box, b: Box) {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}
