import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { GROUP_WRAP_PADDING, GROUP_WRAP_TOP_PADDING } from "@/lib/canvas/canvas-node-geometry";
import { uploadImage } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { compileShotPrompt, type EcomInputImage, type PlannedShot } from "@/lib/ecom/planner";

const CELL = 320;
const GAP = 40;

function nextStartPosition(existing: CanvasNodeData[]) {
    const right = existing.reduce((max, node) => Math.max(max, node.position.x + node.width), 0);
    const top = existing.length ? Math.min(...existing.map((node) => node.position.y)) : 0;
    return { x: existing.length ? right + 200 : 80, y: existing.length ? top : 80 };
}

/** 单张成品图一键进入无限画布编辑：左侧放原商品图，右侧放成品图（附带提示词与参数）并自动连线。 */
export async function placeSingleShotOnCanvas(params: {
    shot: PlannedShot;
    productImages: EcomInputImage[];
    styleRefCount: number;
    campaignStyleLock: string;
    model: string;
    targetProjectId: string;
    projectTitle: string;
}) {
    if (!params.shot.blob) throw new Error("该分镜尚未生成图片");
    const store = useCanvasStore.getState();
    const projectId = params.targetProjectId === "new" ? store.createProject(`${params.projectTitle} · ${params.shot.displayName}`) : params.targetProjectId;
    const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
    const existingNodes = project?.nodes || [];
    const existingConnections = project?.connections || [];
    const start = nextStartPosition(existingNodes);

    const newNodes: CanvasNodeData[] = [];
    const newConnections: CanvasConnection[] = [];
    const primaryProduct = params.productImages[0];
    let productNodeId: string | null = null;
    let shotX = start.x;

    if (primaryProduct) {
        const uploadedProduct = await uploadImage(primaryProduct.file);
        const pSize = fitNodeSize(uploadedProduct.width, uploadedProduct.height, CELL, CELL);
        productNodeId = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        newNodes.push({
            id: productNodeId,
            type: CanvasNodeType.Image,
            title: `商品原图 · ${primaryProduct.file.name}`,
            position: { x: start.x, y: start.y },
            ...pSize,
            metadata: imageMetadata(uploadedProduct),
        });
        shotX = start.x + pSize.width + 120;
    }

    const uploadedShot = await uploadImage(params.shot.blob);
    const sSize = fitNodeSize(uploadedShot.width, uploadedShot.height, CELL, CELL);
    const shotNodeId = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const fullPrompt = compileShotPrompt(params.shot, params.campaignStyleLock, params.productImages.length, params.styleRefCount);

    newNodes.push({
        id: shotNodeId,
        type: CanvasNodeType.Image,
        title: params.shot.displayName,
        position: { x: shotX, y: start.y },
        ...sSize,
        metadata: {
            ...imageMetadata(uploadedShot),
            prompt: fullPrompt,
            size: params.shot.size,
            model: params.model,
            generationType: "edit",
        },
    });

    if (productNodeId) {
        newConnections.push({
            id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            fromNodeId: productNodeId,
            toNodeId: shotNodeId,
        });
    }

    store.updateProject(projectId, {
        nodes: [...existingNodes, ...newNodes],
        connections: [...existingConnections, ...newConnections],
    });
    return projectId;
}

/** 整套成品图成组放入无限画布（每行 4 张，左侧原图 + 全部成品图）。 */
export async function placeSuiteOnCanvas(params: {
    shots: PlannedShot[];
    productImages: EcomInputImage[];
    styleRefCount: number;
    campaignStyleLock: string;
    model: string;
    targetProjectId: string;
    projectTitle: string;
}) {
    const doneShots = params.shots.filter((shot) => shot.status === "success" && shot.blob);
    if (!doneShots.length) throw new Error("没有可放入画布的成品图");

    const store = useCanvasStore.getState();
    const projectId = params.targetProjectId === "new" ? store.createProject(`${params.projectTitle} ${new Date().toLocaleTimeString()}`) : params.targetProjectId;
    const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
    const existingNodes = project?.nodes || [];
    const start = nextStartPosition(existingNodes);

    const groupId = `group-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const members: CanvasNodeData[] = [];
    const cols = 4;

    const entries: Array<{ title: string; blob: Blob; prompt?: string; size?: string }> = [
        ...params.productImages.slice(0, 1).map((img) => ({ title: `商品原图 · ${img.file.name}`, blob: img.file as Blob })),
        ...doneShots.map((shot) => ({
            title: `${String(shot.index + 1).padStart(2, "0")}_${shot.displayName}`,
            blob: shot.blob!,
            prompt: compileShotPrompt(shot, params.campaignStyleLock, params.productImages.length, params.styleRefCount),
            size: shot.size,
        })),
    ];

    let maxRight = start.x + GROUP_WRAP_PADDING;
    let cursorY = start.y + GROUP_WRAP_TOP_PADDING;

    for (let rowStart = 0; rowStart < entries.length; rowStart += cols) {
        const rowItems = entries.slice(rowStart, rowStart + cols);
        let cursorX = start.x + GROUP_WRAP_PADDING;
        let rowHeight = 0;
        for (const item of rowItems) {
            const uploaded = await uploadImage(item.blob);
            const size = fitNodeSize(uploaded.width, uploaded.height, CELL, CELL);
            members.push({
                id: `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                type: CanvasNodeType.Image,
                title: item.title,
                position: { x: cursorX, y: cursorY },
                ...size,
                metadata: {
                    ...imageMetadata(uploaded),
                    groupId,
                    ...(item.prompt ? { prompt: item.prompt, size: item.size, model: params.model, generationType: "edit" as const } : {}),
                },
            });
            cursorX += size.width + GAP;
            rowHeight = Math.max(rowHeight, size.height);
        }
        maxRight = Math.max(maxRight, cursorX - GAP);
        cursorY += rowHeight + GAP;
    }

    const groupNode: CanvasNodeData = {
        id: groupId,
        type: CanvasNodeType.Group,
        title: `${params.projectTitle}（${doneShots.length} 张）`,
        position: { x: start.x, y: start.y },
        width: maxRight + GROUP_WRAP_PADDING - start.x,
        height: cursorY - GAP + GROUP_WRAP_PADDING - start.y,
        metadata: { status: "idle" },
    };

    store.updateProject(projectId, { nodes: [...existingNodes, groupNode, ...members] });
    return projectId;
}
