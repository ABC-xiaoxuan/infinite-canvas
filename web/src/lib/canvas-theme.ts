export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

/** 与全站 Apple HIG × 工作室极简靛蓝配色统一 */
export const canvasThemes = {
    light: {
        canvas: {
            background: "#f2f3f7",
            dot: "rgba(60, 60, 67, 0.24)",
            line: "rgba(60, 60, 67, 0.1)",
            selectionStroke: "#4f46e5",
            selectionFill: "rgba(79, 70, 229, 0.08)",
        },
        node: {
            label: "#6e6e73",
            fill: "#eceef2",
            panel: "#ffffff",
            stroke: "rgba(60, 60, 67, 0.14)",
            activeStroke: "#4f46e5",
            placeholder: "#8e8e93",
            text: "#1d1d1f",
            muted: "#6e6e73",
            faint: "#aeaeb2",
        },
        toolbar: {
            panel: "rgba(255, 255, 255, 0.88)",
            border: "rgba(60, 60, 67, 0.12)",
            item: "#515154",
            itemHover: "rgba(79, 70, 229, 0.08)",
            activeBg: "rgba(79, 70, 229, 0.12)",
            activeText: "#3730a3",
        },
    },
    dark: {
        canvas: {
            background: "#111216",
            dot: "rgba(245, 245, 247, 0.2)",
            line: "rgba(245, 245, 247, 0.08)",
            selectionStroke: "#6366f1",
            selectionFill: "rgba(99, 102, 241, 0.14)",
        },
        node: {
            label: "#c7c7cc",
            fill: "#23262f",
            panel: "#1a1c22",
            stroke: "rgba(255, 255, 255, 0.1)",
            activeStroke: "#6366f1",
            placeholder: "#8e8e93",
            text: "#f5f5f7",
            muted: "#98989f",
            faint: "#636366",
        },
        toolbar: {
            panel: "rgba(26, 28, 34, 0.88)",
            border: "rgba(255, 255, 255, 0.1)",
            item: "#c7c7cc",
            itemHover: "rgba(99, 102, 241, 0.14)",
            activeBg: "rgba(99, 102, 241, 0.2)",
            activeText: "#e0e7ff",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
