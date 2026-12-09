import { Button, ColorPicker, Input, InputNumber, Select, Space, Switch } from "antd";
import { Plus, Trash2 } from "lucide-react";

import type { BatchPreset } from "@/lib/batch/presets";
import type { NormRect } from "@/lib/batch/layout";

type Props = { preset: BatchPreset; onChange: (preset: BatchPreset) => void };

const pct = (value: number) => Math.round(value * 100);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label className="flex items-center justify-between gap-3 text-sm">
            <span className="shrink-0 text-stone-500 dark:text-stone-400">{label}</span>
            <div className="min-w-0">{children}</div>
        </label>
    );
}

function RectField({ label, value, onChange }: { label: string; value: NormRect; onChange: (value: NormRect) => void }) {
    return (
        <div className="space-y-1">
            <div className="text-sm text-stone-500 dark:text-stone-400">{label}（%：左 / 上 / 宽 / 高）</div>
            <Space.Compact block>
                {(["x", "y", "w", "h"] as const).map((key) => (
                    <InputNumber key={key} size="small" min={0} max={100} value={pct(value[key])} onChange={(next) => onChange({ ...value, [key]: (Number(next) || 0) / 100 })} className="!w-1/4" />
                ))}
            </Space.Compact>
        </div>
    );
}

/** 快捷词参数编辑：只改当前任务里的副本，保存为新快捷词时才写入预设。 */
export function PresetParamsEditor({ preset, onChange }: Props) {
    const update = (patch: Partial<BatchPreset>) => onChange({ ...preset, ...patch });
    return (
        <div className="space-y-3">
            <Field label="输出格式">
                <Select size="small" value={preset.format} onChange={(format) => update({ format })} options={[{ value: "png", label: "PNG" }, { value: "jpeg", label: "JPG" }]} className="w-28" />
            </Field>
            {preset.sku ? <SkuParams preset={preset} onChange={onChange} /> : null}
            {preset.dimension ? <DimensionParams preset={preset} onChange={onChange} /> : null}
            {preset.scene ? <SceneParams preset={preset} onChange={onChange} /> : null}
        </div>
    );
}

function SkuParams({ preset, onChange }: Props) {
    const sku = preset.sku!;
    const set = (patch: Partial<typeof sku>) => onChange({ ...preset, sku: { ...sku, ...patch } });
    const setText = (patch: Partial<typeof sku.text>) => set({ text: { ...sku.text, ...patch } });
    return (
        <>
            <Field label="画板尺寸">
                <Space.Compact>
                    <InputNumber size="small" min={100} max={4000} value={sku.width} onChange={(width) => set({ width: Number(width) || 800 })} />
                    <InputNumber size="small" min={100} max={4000} value={sku.height} onChange={(height) => set({ height: Number(height) || 800 })} />
                </Space.Compact>
            </Field>
            <RectField label="商品放置区" value={sku.productRect} onChange={(productRect) => set({ productRect })} />
            <RectField label="SKU 名称文字区" value={sku.textRect} onChange={(textRect) => set({ textRect })} />
            <div className="space-y-1">
                <div className="flex items-center justify-between text-sm text-stone-500 dark:text-stone-400">
                    <span>模板装饰/遮挡区（不能盖住商品）</span>
                    <Button size="small" type="text" icon={<Plus className="size-3.5" />} onClick={() => set({ coverRects: [...sku.coverRects, { x: 0, y: 0, w: 0.2, h: 0.1 }] })} />
                </div>
                {sku.coverRects.map((rect, index) => (
                    <div key={index} className="flex items-center gap-1">
                        <div className="flex-1">
                            <RectField label={`遮挡区 ${index + 1}`} value={rect} onChange={(next) => set({ coverRects: sku.coverRects.map((item, i) => (i === index ? next : item)) })} />
                        </div>
                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} onClick={() => set({ coverRects: sku.coverRects.filter((_, i) => i !== index) })} />
                    </div>
                ))}
            </div>
            <Field label="商品压在模板上方">
                <Switch size="small" checked={sku.productAboveTemplate} onChange={(productAboveTemplate) => set({ productAboveTemplate })} />
            </Field>
            <div className="text-xs text-stone-400">关闭后模板盖在商品上（适合中间透明的 PNG 模板），会检测模板是否遮住商品主体。</div>
            <Field label="字号范围">
                <Space.Compact>
                    <InputNumber size="small" min={8} max={200} value={sku.text.minFontSize} onChange={(value) => setText({ minFontSize: Number(value) || 12 })} />
                    <InputNumber size="small" min={8} max={300} value={sku.text.maxFontSize} onChange={(value) => setText({ maxFontSize: Number(value) || 48 })} />
                </Space.Compact>
            </Field>
            <Field label="字重 / 对齐">
                <Space.Compact>
                    <Select size="small" value={sku.text.fontWeight} onChange={(fontWeight) => setText({ fontWeight })} options={["400", "500", "700", "900"].map((value) => ({ value, label: value }))} className="w-20" />
                    <Select size="small" value={sku.text.align} onChange={(align) => setText({ align })} options={[{ value: "left", label: "左" }, { value: "center", label: "中" }, { value: "right", label: "右" }]} className="w-16" />
                </Space.Compact>
            </Field>
            <Field label="字体">
                <Input size="small" value={sku.text.fontFamily} onChange={(event) => setText({ fontFamily: event.target.value })} className="!w-48" />
            </Field>
            <Field label="文字颜色">
                <ColorPicker size="small" value={sku.text.color} onChange={(color) => setText({ color: color.toHexString() })} />
            </Field>
            <Field label="文字描边">
                <Space>
                    <ColorPicker size="small" value={sku.text.strokeColor || "#ffffff"} onChange={(color) => setText({ strokeColor: color.toHexString() })} />
                    <InputNumber size="small" min={0} max={20} value={sku.text.strokeWidth || 0} onChange={(value) => setText({ strokeWidth: Number(value) || 0 })} />
                </Space>
            </Field>
            <Field label="文字底色">
                <Space>
                    <Switch size="small" checked={Boolean(sku.textBackground)} onChange={(on) => set({ textBackground: on ? "#ffffff" : undefined })} />
                    {sku.textBackground ? <ColorPicker size="small" value={sku.textBackground} onChange={(color) => set({ textBackground: color.toHexString() })} /> : null}
                </Space>
            </Field>
        </>
    );
}

function DimensionParams({ preset, onChange }: Props) {
    const dimension = preset.dimension!;
    const set = (patch: Partial<typeof dimension>) => onChange({ ...preset, dimension: { ...dimension, ...patch } });
    const setStyle = (patch: Partial<typeof dimension.style>) => set({ style: { ...dimension.style, ...patch } });
    return (
        <>
            <div className="space-y-1">
                <div className="flex items-center justify-between text-sm text-stone-500 dark:text-stone-400">
                    <span>标注项（部位 / 单位 / 位置）</span>
                    <Button size="small" type="text" icon={<Plus className="size-3.5" />} onClick={() => set({ items: [...dimension.items, { id: `d${Date.now()}`, label: "长", unit: "cm", side: "top", offset: 0 }] })} />
                </div>
                {dimension.items.map((item, index) => (
                    <div key={item.id} className="flex items-center gap-1">
                        <Input size="small" value={item.label} onChange={(event) => set({ items: dimension.items.map((it, i) => (i === index ? { ...it, label: event.target.value } : it)) })} className="!w-16" />
                        <Input size="small" value={item.unit} onChange={(event) => set({ items: dimension.items.map((it, i) => (i === index ? { ...it, unit: event.target.value } : it)) })} className="!w-16" />
                        <Select
                            size="small"
                            value={item.side}
                            onChange={(side) => set({ items: dimension.items.map((it, i) => (i === index ? { ...it, side } : it)) })}
                            options={[
                                { value: "top", label: "上方（横向）" },
                                { value: "bottom", label: "下方（横向）" },
                                { value: "left", label: "左侧（纵向）" },
                                { value: "right", label: "右侧（纵向）" },
                            ]}
                            className="w-32"
                        />
                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} onClick={() => set({ items: dimension.items.filter((_, i) => i !== index) })} />
                    </div>
                ))}
            </div>
            <Field label="线条颜色">
                <ColorPicker size="small" value={dimension.style.color} onChange={(color) => setStyle({ color: color.toHexString() })} />
            </Field>
            <Field label="线宽 / 字号 / 箭头">
                <Space.Compact>
                    <InputNumber size="small" min={1} max={20} value={dimension.style.lineWidth} onChange={(value) => setStyle({ lineWidth: Number(value) || 2 })} />
                    <InputNumber size="small" min={8} max={120} value={dimension.style.fontSize} onChange={(value) => setStyle({ fontSize: Number(value) || 22 })} />
                    <InputNumber size="small" min={4} max={60} value={dimension.style.arrowSize} onChange={(value) => setStyle({ arrowSize: Number(value) || 12 })} />
                </Space.Compact>
            </Field>
            <Field label="标注线离商品距离">
                <InputNumber size="small" min={0} max={300} value={dimension.style.gap} onChange={(value) => setStyle({ gap: Number(value) || 0 })} />
            </Field>
        </>
    );
}

function SceneParams({ preset, onChange }: Props) {
    const scene = preset.scene!;
    const set = (patch: Partial<typeof scene>) => onChange({ ...preset, scene: { ...scene, ...patch } });
    return (
        <>
            <Field label="每张原图生成几张">
                <InputNumber size="small" min={1} max={20} precision={0} value={scene.perImage} onChange={(value) => set({ perImage: Math.max(1, Math.floor(Number(value) || 1)) })} />
            </Field>
            <Field label="背景策略">
                <Select
                    size="small"
                    value={scene.strategy}
                    onChange={(strategy) => set({ strategy })}
                    options={[
                        { value: "perImage", label: "每张图轮换不同背景" },
                        { value: "shared", label: "全部商品共用一套 N 个背景" },
                    ]}
                    className="w-48"
                />
            </Field>
            <div className="space-y-1">
                <div className="text-sm text-stone-500 dark:text-stone-400">场景描述（每项一个背景）</div>
                <Select mode="tags" size="small" value={scene.scenes} onChange={(scenes) => set({ scenes })} className="w-full" tokenSeparators={["，", ","]} />
            </div>
            <Field label="输出比例">
                <Select size="small" value={scene.size} onChange={(size) => set({ size })} options={["1:1", "3:4", "4:3", "9:16", "16:9"].map((value) => ({ value, label: value }))} className="w-24" />
            </Field>
            <Field label="商品占画面（%）">
                <InputNumber size="small" min={10} max={95} value={pct(scene.subjectRatio)} onChange={(value) => set({ subjectRatio: (Number(value) || 60) / 100 })} className="!w-20" />
            </Field>
            <Field label="写实程度 / 影子">
                <Space.Compact>
                    <Select size="small" value={scene.realism} onChange={(realism) => set({ realism })} options={["写实", "半写实", "插画"].map((value) => ({ value, label: value }))} className="w-24" />
                    <Select size="small" value={scene.shadow} onChange={(shadow) => set({ shadow })} options={["无", "柔和", "明显"].map((value) => ({ value, label: value }))} className="w-20" />
                </Space.Compact>
            </Field>
            <Field label="光照风格">
                <Input size="small" value={scene.lighting} onChange={(event) => set({ lighting: event.target.value })} className="!w-40" />
            </Field>
            <div className="space-y-1">
                <div className="text-sm text-stone-500 dark:text-stone-400">不允许出现的元素</div>
                <Input size="small" value={scene.forbidden} onChange={(event) => set({ forbidden: event.target.value })} />
            </div>
        </>
    );
}
