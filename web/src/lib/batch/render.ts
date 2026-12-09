import { boxesOverlap, containBox, contrastRatio, detectSubjectBox, fitSingleLine, parseHexColor, toBox, type Box, type NormRect, type TextStyle } from "@/lib/batch/layout";

export type RenderWarning = "nameTooLong" | "lowContrast" | "subjectOverlapsText" | "subjectNotDetected" | "subjectCovered";

export type RenderOutput = { blob: Blob; width: number; height: number; warnings: RenderWarning[] };

export type ExportFormat = "png" | "jpeg";

export async function loadBitmap(source: Blob | string) {
    const blob = typeof source === "string" ? await (await fetch(source)).blob() : source;
    return createImageBitmap(blob);
}

function createCanvas(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width);
    canvas.height = Math.round(height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D 不可用");
    return { canvas, ctx };
}

function toBlob(canvas: HTMLCanvasElement, format: ExportFormat) {
    return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("导出图片失败"))), format === "png" ? "image/png" : "image/jpeg", 0.92));
}

/** 原图中商品主体的外接框（原图像素坐标）。检测失败时退回整张图。 */
export function subjectBoxOf(bitmap: ImageBitmap) {
    const scale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
    const { ctx } = createCanvas(bitmap.width * scale, bitmap.height * scale);
    ctx.drawImage(bitmap, 0, 0, bitmap.width * scale, bitmap.height * scale);
    const { data, width, height } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    const box = detectSubjectBox(data, width, height);
    if (!box || box.w * box.h < width * height * 0.01) return { box: { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, detected: false };
    return { box: { x: box.x / scale, y: box.y / scale, w: box.w / scale, h: box.h / scale }, detected: true };
}

function measureWith(ctx: CanvasRenderingContext2D, style: TextStyle) {
    return (text: string, fontSize: number, letterSpacing: number) => {
        ctx.font = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
        ctx.letterSpacing = `${letterSpacing}px`;
        return ctx.measureText(text).width;
    };
}

function averageColor(ctx: CanvasRenderingContext2D, box: Box): [number, number, number] {
    const x = Math.max(0, Math.floor(box.x));
    const y = Math.max(0, Math.floor(box.y));
    const w = Math.max(1, Math.min(ctx.canvas.width - x, Math.floor(box.w)));
    const h = Math.max(1, Math.min(ctx.canvas.height - y, Math.floor(box.h)));
    const { data } = ctx.getImageData(x, y, w, h);
    let r = 0;
    let g = 0;
    let b = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
    }
    return [r / count, g / count, b / count];
}

function drawSingleLine(ctx: CanvasRenderingContext2D, text: string, box: Box, style: TextStyle, fontSize: number, letterSpacing: number) {
    ctx.save();
    ctx.font = `${style.fontWeight} ${fontSize}px ${style.fontFamily}`;
    ctx.letterSpacing = `${letterSpacing}px`;
    ctx.textBaseline = "middle";
    ctx.textAlign = style.align;
    const x = style.align === "left" ? box.x : style.align === "right" ? box.x + box.w : box.x + box.w / 2;
    const y = box.y + box.h / 2;
    if (style.strokeColor && style.strokeWidth) {
        ctx.lineJoin = "round";
        ctx.lineWidth = style.strokeWidth * 2;
        ctx.strokeStyle = style.strokeColor;
        ctx.strokeText(text, x, y);
    }
    ctx.fillStyle = style.color;
    ctx.fillText(text, x, y);
    ctx.restore();
}

export type SkuLayout = {
    width: number;
    height: number;
    productRect: NormRect;
    textRect: NormRect;
    /** 模板上的装饰/遮挡区：绘制在商品之上，不能盖住商品主体。 */
    coverRects: NormRect[];
    /** 商品放在模板之上（模板中间留空/透明时可设为 false 让模板盖住商品背景）。 */
    productAboveTemplate: boolean;
    text: TextStyle;
    /** 文字底色，用于对比度不足时由用户手动开启。 */
    textBackground?: string;
};

export type SkuOverride = Partial<{ productRect: NormRect; textRect: NormRect; maxFontSize: number; color: string }>;

/** 商品图 + 模板 + 名称 → SKU 成品图。商品等比放入商品区，不拉伸不裁切。 */
export async function renderSku(product: ImageBitmap, template: ImageBitmap | null, name: string, layout: SkuLayout, override: SkuOverride | undefined, format: ExportFormat): Promise<RenderOutput> {
    const { canvas, ctx } = createCanvas(layout.width, layout.height);
    const warnings: RenderWarning[] = [];
    const productRect = toBox(override?.productRect || layout.productRect, canvas.width, canvas.height);
    const textRect = toBox(override?.textRect || layout.textRect, canvas.width, canvas.height);
    const style: TextStyle = { ...layout.text, maxFontSize: override?.maxFontSize || layout.text.maxFontSize, color: override?.color || layout.text.color };

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const subject = subjectBoxOf(product);
    if (!subject.detected) warnings.push("subjectNotDetected");
    // 用主体外接框（带少量留白）放入商品区，让商品尽可能大且不被裁切
    const pad = subject.detected ? Math.max(subject.box.w, subject.box.h) * 0.04 : 0;
    const crop = { x: Math.max(0, subject.box.x - pad), y: Math.max(0, subject.box.y - pad), w: Math.min(product.width, subject.box.w + pad * 2), h: Math.min(product.height, subject.box.h + pad * 2) };
    crop.w = Math.min(crop.w, product.width - crop.x);
    crop.h = Math.min(crop.h, product.height - crop.y);
    const placed = containBox(crop.w, crop.h, productRect);
    const drawProduct = () => ctx.drawImage(product, crop.x, crop.y, crop.w, crop.h, placed.x, placed.y, placed.w, placed.h);

    if (template && !layout.productAboveTemplate) {
        drawProduct();
        ctx.drawImage(template, 0, 0, canvas.width, canvas.height);
    } else {
        if (template) ctx.drawImage(template, 0, 0, canvas.width, canvas.height);
        drawProduct();
    }
    const subjectOnCanvas = { x: placed.x + (subject.box.x - crop.x) * (placed.w / crop.w), y: placed.y + (subject.box.y - crop.y) * (placed.h / crop.h), w: subject.box.w * (placed.w / crop.w), h: subject.box.h * (placed.h / crop.h) };
    // 模板压在商品上时，检查模板非透明区是否覆盖主体
    if (template && !layout.productAboveTemplate && subject.detected && templateCoversBox(template, canvas.width, canvas.height, subjectOnCanvas)) warnings.push("subjectCovered");
    for (const rect of layout.coverRects) {
        const cover = toBox(rect, canvas.width, canvas.height);
        if (boxesOverlap(cover, subjectOnCanvas) > subjectOnCanvas.w * subjectOnCanvas.h * 0.02) warnings.push("subjectCovered");
    }
    if (boxesOverlap(textRect, subjectOnCanvas) > textRect.w * textRect.h * 0.05) warnings.push("subjectOverlapsText");

    if (layout.textBackground) {
        ctx.fillStyle = layout.textBackground;
        ctx.fillRect(textRect.x, textRect.y, textRect.w, textRect.h);
    }
    const fit = fitSingleLine(name, textRect.w, style, measureWith(ctx, style));
    if (!fit.ok) warnings.push("nameTooLong");
    const background = averageColor(ctx, textRect);
    if (contrastRatio(parseHexColor(style.color), background) < 3 && !(style.strokeColor && style.strokeWidth)) warnings.push("lowContrast");
    if (fit.ok) drawSingleLine(ctx, name, textRect, style, fit.fontSize, fit.letterSpacing);

    return { blob: await toBlob(canvas, format), width: canvas.width, height: canvas.height, warnings: [...new Set(warnings)] };
}

function templateCoversBox(template: ImageBitmap, width: number, height: number, box: Box) {
    const { ctx } = createCanvas(width, height);
    ctx.drawImage(template, 0, 0, width, height);
    const x = Math.max(0, Math.floor(box.x));
    const y = Math.max(0, Math.floor(box.y));
    const w = Math.max(1, Math.min(width - x, Math.floor(box.w)));
    const h = Math.max(1, Math.min(height - y, Math.floor(box.h)));
    const { data } = ctx.getImageData(x, y, w, h);
    let opaque = 0;
    for (let i = 3; i < data.length; i += 16) if (data[i] > 200) opaque += 1;
    return opaque / (data.length / 16) > 0.1;
}

export type DimensionSide = "top" | "bottom" | "left" | "right";
export type DimensionItem = { id: string; label: string; value: string; unit: string; side: DimensionSide; offset: number };
export type DimensionStyle = { color: string; lineWidth: number; fontSize: number; fontFamily: string; gap: number; arrowSize: number };

/** 在商品图上画尺寸标注线。数值完全来自用户输入；锚点使用主体外接框，可用 offset 微调。 */
export async function renderDimensions(product: ImageBitmap, items: DimensionItem[], style: DimensionStyle, format: ExportFormat): Promise<RenderOutput> {
    const margin = Math.round(Math.max(product.width, product.height) * 0.12);
    const { canvas, ctx } = createCanvas(product.width + margin * 2, product.height + margin * 2);
    const warnings: RenderWarning[] = [];
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(product, margin, margin);
    const subject = subjectBoxOf(product);
    if (!subject.detected) warnings.push("subjectNotDetected");
    const box = { x: subject.box.x + margin, y: subject.box.y + margin, w: subject.box.w, h: subject.box.h };
    const scale = Math.max(product.width, product.height) / 800;
    const lineWidth = style.lineWidth * scale;
    const fontSize = style.fontSize * scale;
    const arrow = style.arrowSize * scale;
    const sideCount: Record<DimensionSide, number> = { top: 0, bottom: 0, left: 0, right: 0 };

    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineWidth = lineWidth;
    ctx.font = `600 ${fontSize}px ${style.fontFamily}`;
    for (const item of items) {
        if (!item.value.trim()) continue;
        const index = sideCount[item.side]++;
        const distance = (style.gap + index * (style.fontSize + style.gap)) * scale + item.offset * scale;
        const text = `${item.label ? `${item.label} ` : ""}${item.value}${item.unit}`;
        const horizontal = item.side === "top" || item.side === "bottom";
        if (horizontal) {
            const y = item.side === "top" ? box.y - distance : box.y + box.h + distance;
            drawDimensionLine(ctx, box.x, y, box.x + box.w, y, arrow);
            extension(ctx, box.x, item.side === "top" ? box.y : box.y + box.h, box.x, y, lineWidth);
            extension(ctx, box.x + box.w, item.side === "top" ? box.y : box.y + box.h, box.x + box.w, y, lineWidth);
            drawLabel(ctx, text, box.x + box.w / 2, y, fontSize);
        } else {
            const x = item.side === "left" ? box.x - distance : box.x + box.w + distance;
            drawDimensionLine(ctx, x, box.y, x, box.y + box.h, arrow);
            extension(ctx, item.side === "left" ? box.x : box.x + box.w, box.y, x, box.y, lineWidth);
            extension(ctx, item.side === "left" ? box.x : box.x + box.w, box.y + box.h, x, box.y + box.h, lineWidth);
            ctx.save();
            ctx.translate(x, box.y + box.h / 2);
            ctx.rotate(-Math.PI / 2);
            drawLabel(ctx, text, 0, 0, fontSize);
            ctx.restore();
        }
    }
    return { blob: await toBlob(canvas, format), width: canvas.width, height: canvas.height, warnings };
}

function extension(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, lineWidth: number) {
    ctx.save();
    ctx.setLineDash([lineWidth * 3, lineWidth * 3]);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
}

function drawDimensionLine(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, arrow: number) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const angle = Math.atan2(y2 - y1, x2 - x1);
    for (const [x, y, a] of [
        [x1, y1, angle + Math.PI],
        [x2, y2, angle],
    ] as const) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - arrow * Math.cos(a - Math.PI / 7), y - arrow * Math.sin(a - Math.PI / 7));
        ctx.lineTo(x - arrow * Math.cos(a + Math.PI / 7), y - arrow * Math.sin(a + Math.PI / 7));
        ctx.closePath();
        ctx.fill();
    }
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fontSize: number) {
    const width = ctx.measureText(text).width + fontSize * 0.8;
    const height = fontSize * 1.4;
    const color = ctx.fillStyle;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x - width / 2, y - height / 2, width, height);
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y);
}

/** 把任意图片按画板尺寸等比铺满白底（AI 结果尺寸不一时统一输出规格）。 */
export async function fitToBoard(source: Blob, width: number, height: number, format: ExportFormat): Promise<RenderOutput> {
    const bitmap = await loadBitmap(source);
    const { canvas, ctx } = createCanvas(width, height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.drawImage(bitmap, (width - w) / 2, (height - h) / 2, w, h);
    bitmap.close();
    return { blob: await toBlob(canvas, format), width, height, warnings: [] };
}
