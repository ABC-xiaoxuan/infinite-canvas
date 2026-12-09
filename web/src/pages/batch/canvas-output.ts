import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { uploadImage } from "@/services/image-storage";
import { imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { GROUP_WRAP_PADDING, GROUP_WRAP_TOP_PADDING } from "@/lib/canvas/canvas-node-geometry";
import type { InputAsset, OutputVariant } from "@/pages/batch/batch-job";

const CELL = 300;
const GAP = 32;

/** 每张原图一个分组：左侧原图 + 右侧成品，分组纵向排列，整体放在现有节点右侧。 */
export async function buildCanvasNodes(inputs: InputAsset[], variants: OutputVariant[], existing: CanvasNodeData[], title: string) {
    const right = existing.reduce((max, node) => Math.max(max, node.position.x + node.width), 0);
    const top = existing.length ? Math.min(...existing.map((node) => node.position.y)) : 0;
    const startX = existing.length ? right + 200 : 0;
    let y = top;
    const nodes: CanvasNodeData[] = [];
    for (const input of inputs) {
        const outputs = variants.filter((variant) => variant.inputId === input.id && variant.status === "success" && variant.blob);
        if (!outputs.length) continue;
        const groupId = `group-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const items = [{ blob: input.file as Blob, name: input.file.name }, ...outputs.map((variant) => ({ blob: variant.blob!, name: variant.fileName }))];
        const members: CanvasNodeData[] = [];
        let x = startX + GROUP_WRAP_PADDING;
        let rowHeight = 0;
        for (const item of items) {
            const uploaded = await uploadImage(item.blob);
            const size = fitNodeSize(uploaded.width, uploaded.height, CELL, CELL);
            members.push({
                id: `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                type: CanvasNodeType.Image,
                title: item.name,
                position: { x, y: y + GROUP_WRAP_TOP_PADDING },
                ...size,
                metadata: { ...imageMetadata(uploaded), groupId },
            });
            x += size.width + GAP;
            rowHeight = Math.max(rowHeight, size.height);
        }
        const group: CanvasNodeData = {
            id: groupId,
            type: CanvasNodeType.Group,
            title: `${title} · ${input.file.name}`,
            position: { x: startX, y },
            width: x - GAP + GROUP_WRAP_PADDING - startX,
            height: rowHeight + GROUP_WRAP_TOP_PADDING + GROUP_WRAP_PADDING,
            metadata: { status: "idle" },
        };
        nodes.push(group, ...members);
        y += group.height + GAP * 2;
    }
    return nodes;
}
