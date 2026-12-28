import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { fitNodeSize } from "@/lib/canvas/canvas-node-size";
import { imageMetadata } from "@/lib/canvas/canvas-node-factory";
import { GROUP_WRAP_PADDING, GROUP_WRAP_TOP_PADDING } from "@/lib/canvas/canvas-node-geometry";
import { uploadImage } from "@/services/image-storage";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import type { PlannedWeddingFrame, WeddingRefImage } from "@/lib/wedding/planner";

const CELL = 320;
const GAP = 40;

function nextStartPosition(existing: CanvasNodeData[]) {
    const right = existing.reduce((max, node) => Math.max(max, node.position.x + node.width), 0);
    const top = existing.length ? Math.min(...existing.map((node) => node.position.y)) : 0;
    return { x: existing.length ? right + 200 : 80, y: existing.length ? top : 80 };
}

/** 单张婚纱成片一键进入无限画布精修（左侧放人物参考图，右侧放成片并连线） */
export async function placeSingleWeddingFrameOnCanvas(params: {
    frame: PlannedWeddingFrame;
    refs: WeddingRefImage[];
    model: string;
    targetProjectId: string;
    projectTitle: string;
}) {
    if (!params.frame.blob) throw new Error("该分镜尚未生成图片");
    const store = useCanvasStore.getState();
    const projectId =
        params.targetProjectId === "new"
            ? store.createProject(`${params.projectTitle} · ${params.frame.storyBeat}`)
            : params.targetProjectId;
    const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
    const existingNodes = project?.nodes || [];
    const existingConnections = project?.connections || [];
    const start = nextStartPosition(existingNodes);

    const newNodes: CanvasNodeData[] = [];
    const newConnections: CanvasConnection[] = [];
    const refNodeIds: string[] = [];

    for (let i = 0; i < params.refs.length; i += 1) {
        const ref = params.refs[i];
        const uploadedRef = await uploadImage(ref.file);
        const rSize = fitNodeSize(uploadedRef.width, uploadedRef.height, 220, 220);
        const refNodeId = `image-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        refNodeIds.push(refNodeId);
        newNodes.push({
            id: refNodeId,
            type: CanvasNodeType.Image,
            title: ref.label,
            position: { x: start.x, y: start.y + i * (rSize.height + 28) },
            ...rSize,
            metadata: imageMetadata(uploadedRef),
        });
    }

    const uploadedShot = await uploadImage(params.frame.blob);
    const sSize = fitNodeSize(uploadedShot.width, uploadedShot.height, CELL, CELL);
    const shotNodeId = `image-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const shotX = refNodeIds.length ? start.x + 320 : start.x;

    newNodes.push({
        id: shotNodeId,
        type: CanvasNodeType.Image,
        title: params.frame.storyBeat,
        position: { x: shotX, y: start.y },
        ...sSize,
        metadata: {
            ...imageMetadata(uploadedShot),
            prompt: params.frame.prompt,
            size: params.frame.size,
            model: params.model,
            generationType: "edit",
        },
    });

    for (const refNodeId of refNodeIds) {
        newConnections.push({
            id: `conn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            fromNodeId: refNodeId,
            toNodeId: shotNodeId,
        });
    }

    store.updateProject(projectId, {
        nodes: [...existingNodes, ...newNodes],
        connections: [...existingConnections, ...newConnections],
    });
    return projectId;
}

/** 整套婚纱成品图成组放入无限画布（左侧参考照 + 右侧每行 3 张成片） */
export async function placeWeddingSetOnCanvas(params: {
    frames: PlannedWeddingFrame[];
    refs: WeddingRefImage[];
    model: string;
    targetProjectId: string;
    projectTitle: string;
}) {
    const succeeded = params.frames.filter((item) => item.status === "success" && item.blob);
    if (!succeeded.length) throw new Error("暂无已生成的婚纱成品图");

    const store = useCanvasStore.getState();
    const projectId = params.targetProjectId === "new" ? store.createProject(params.projectTitle) : params.targetProjectId;
    const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
    const existingNodes = project?.nodes || [];
    const existingConnections = project?.connections || [];
    const start = nextStartPosition(existingNodes);

    const groupId = `group-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const innerNodes: CanvasNodeData[] = [];
    const newConnections: CanvasConnection[] = [];
    const refNodeIds: string[] = [];

    for (let i = 0; i < params.refs.length; i += 1) {
        const ref = params.refs[i];
        const uploadedRef = await uploadImage(ref.file);
        const rSize = fitNodeSize(uploadedRef.width, uploadedRef.height, 220, 220);
        const refNodeId = `image-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        refNodeIds.push(refNodeId);
        innerNodes.push({
            id: refNodeId,
            type: CanvasNodeType.Image,
            title: ref.label,
            position: { x: start.x, y: start.y + i * (rSize.height + 28) },
            ...rSize,
            metadata: { ...imageMetadata(uploadedRef), groupId },
        });
    }

    const cols = 3;
    const originX = refNodeIds.length ? start.x + 320 : start.x;
    for (let i = 0; i < succeeded.length; i += 1) {
        const frame = succeeded[i];
        const uploaded = await uploadImage(frame.blob!);
        const sSize = fitNodeSize(uploaded.width, uploaded.height, CELL, CELL);
        const col = i % cols;
        const row = Math.floor(i / cols);
        const nodeId = `image-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
        innerNodes.push({
            id: nodeId,
            type: CanvasNodeType.Image,
            title: `${i + 1}. ${frame.storyBeat}`,
            position: { x: originX + col * (CELL + GAP), y: start.y + row * (CELL + GAP) },
            ...sSize,
            metadata: {
                ...imageMetadata(uploaded),
                prompt: frame.prompt,
                size: frame.size,
                model: params.model,
                generationType: "edit",
                groupId,
            },
        });
        if (refNodeIds[0]) {
            newConnections.push({
                id: `conn-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
                fromNodeId: refNodeIds[0],
                toNodeId: nodeId,
            });
        }
    }

    const left = Math.min(...innerNodes.map((n) => n.position.x)) - GROUP_WRAP_PADDING;
    const top = Math.min(...innerNodes.map((n) => n.position.y)) - GROUP_WRAP_TOP_PADDING;
    const right = Math.max(...innerNodes.map((n) => n.position.x + n.width)) + GROUP_WRAP_PADDING;
    const bottom = Math.max(...innerNodes.map((n) => n.position.y + n.height)) + GROUP_WRAP_PADDING;
    const groupNode: CanvasNodeData = {
        id: groupId,
        type: CanvasNodeType.Group,
        title: params.projectTitle,
        position: { x: left, y: top },
        width: right - left,
        height: bottom - top,
        metadata: {},
    };

    store.updateProject(projectId, {
        nodes: [...existingNodes, groupNode, ...innerNodes],
        connections: [...existingConnections, ...newConnections],
    });
    return projectId;
}
