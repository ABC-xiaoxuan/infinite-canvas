export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

/** 与极简黑白画廊双主题（Lovart 暗黑 × Krea 极净亮色）完全统一 */
export const canvasThemes = {
    light: {
        canvas: {
            background: "#f8f8fa",
            dot: "rgba(10, 10, 14, 0.2)",
            line: "rgba(10, 10, 14, 0.07)",
            selectionStroke: "#0a0a0a",
            selectionFill: "rgba(10, 10, 14, 0.06)",
        },
        node: {
            label: "#6b6b73",
            fill: "#f1f1f4",
            panel: "#ffffff",
            stroke: "rgba(10, 10, 14, 0.12)",
            activeStroke: "#0a0a0a",
            placeholder: "#8e8e93",
            text: "#0a0a0a",
            muted: "#6b6b73",
            faint: "#aeaeb2",
        },
        toolbar: {
            panel: "rgba(255, 255, 255, 0.9)",
            border: "rgba(10, 10, 14, 0.1)",
            item: "#3f3f46",
            itemHover: "rgba(10, 10, 14, 0.06)",
            activeBg: "#0a0a0a",
            activeText: "#ffffff",
        },
    },
    dark: {
        canvas: {
            background: "#0b0b0d",
            dot: "rgba(255, 255, 255, 0.18)",
            line: "rgba(255, 255, 255, 0.06)",
            selectionStroke: "#f5f5f7",
            selectionFill: "rgba(255, 255, 255, 0.08)",
        },
        node: {
            label: "#a1a1aa",
            fill: "#18181c",
            panel: "#141417",
            stroke: "rgba(255, 255, 255, 0.09)",
            activeStroke: "#f5f5f7",
            placeholder: "#71717a",
            text: "#f5f5f7",
            muted: "#8e8e93",
            faint: "#52525b",
        },
        toolbar: {
            panel: "rgba(20, 20, 23, 0.9)",
            border: "rgba(255, 255, 255, 0.1)",
            item: "#d4d4d8",
            itemHover: "rgba(255, 255, 255, 0.08)",
            activeBg: "#f5f5f7",
            activeText: "#0b0b0d",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
