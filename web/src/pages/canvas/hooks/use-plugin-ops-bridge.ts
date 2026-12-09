import { useCallback } from "react";

import { applyCanvasAgentOps, type CanvasAgentOp } from "@/lib/canvas/canvas-agent-ops";
import type { CanvasGenerationMode } from "@/types/canvas";
import type { CanvasConnection, CanvasNodeData, ViewportTransform } from "@/types/canvas";

type PluginOpsBridgeParams = {
    projectId: string;
    title: string;
    nodesRef: React.MutableRefObject<CanvasNodeData[]>;
    connectionsRef: React.MutableRefObject<CanvasConnection[]>;
    selectedNodeIdsRef: React.MutableRefObject<Set<string>>;
    viewportRef: React.MutableRefObject<ViewportTransform>;
    generateNodeRef: React.MutableRefObject<((nodeId: string, mode: CanvasGenerationMode, prompt: string) => Promise<void>) | null>;
    setNodes: (value: CanvasNodeData[]) => void;
    setConnections: (value: CanvasConnection[]) => void;
    setSelectedNodeIds: (ids: Set<string>) => void;
    setSelectedConnectionId: (id: string | null) => void;
    setViewport: (viewport: ViewportTransform) => void;
    setContextMenu: (context: null) => void;
};

/** Applies structured canvas ops (from plugins) with history-safe state updates. */
export function usePluginOpsBridge(params: PluginOpsBridgeParams) {
    const { nodesRef, connectionsRef, selectedNodeIdsRef, viewportRef, generateNodeRef, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, setViewport, setContextMenu } = params;
    return useCallback(
        (ops?: CanvasAgentOp[]) => {
            const safeOps = Array.isArray(ops) ? ops.filter((op) => op?.type) : [];
            const before = { projectId: params.projectId, title: params.title, nodes: nodesRef.current, connections: connectionsRef.current, selectedNodeIds: Array.from(selectedNodeIdsRef.current), viewport: viewportRef.current };            const generationOps = safeOps.filter((op): op is Extract<CanvasAgentOp, { type: "run_generation" }> => op.type === "run_generation" && Boolean(op.nodeId));
            const next = applyCanvasAgentOps(
                before,
                safeOps.filter((op) => op.type !== "run_generation"),
            );
            nodesRef.current = next.nodes;
            connectionsRef.current = next.connections;
            selectedNodeIdsRef.current = new Set(next.selectedNodeIds);
            viewportRef.current = next.viewport;
            setNodes(next.nodes);
            setConnections(next.connections);
            setSelectedNodeIds(new Set(next.selectedNodeIds));
            setSelectedConnectionId(null);
            setViewport(next.viewport);
            setContextMenu(null);
            if (generationOps.length) {
                queueMicrotask(() =>
                    generationOps.forEach((op) => {
                        const target = nodesRef.current.find((node) => node.id === op.nodeId);
                        const prompt = op.prompt?.trim() ? op.prompt : (target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                        void generateNodeRef.current?.(op.nodeId, (op.mode || target?.metadata?.generationMode || "image") as CanvasGenerationMode, prompt);
                    }),
                );
            }
        },
        [params.projectId, params.title, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, setViewport, setContextMenu],
    );
}
