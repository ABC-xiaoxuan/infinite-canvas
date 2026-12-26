import { Component, type ErrorInfo, type ReactNode, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Copy, Home, RefreshCw, RotateCcw } from "lucide-react";
import { isRouteErrorResponse, useRouteError } from "react-router-dom";

const CHUNK_RELOAD_GUARD_KEY = "infinite-canvas:chunk_reload_at";

export function isChunkLoadError(error: unknown): boolean {
    const text =
        error instanceof Error
            ? `${error.name} ${error.message}`
            : typeof error === "string"
              ? error
              : "";
    return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|Unable to preload CSS/i.test(text);
}

/** 站点更新后若旧标签页请求到已失效的分包，自动安全刷新一次（15 秒内最多触发一次防死循环）。 */
export function tryAutoReloadOnChunkError(error: unknown): boolean {
    if (!isChunkLoadError(error)) return false;
    try {
        const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || "0");
        const now = Date.now();
        if (now - last > 15_000) {
            window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(now));
            window.location.reload();
            return true;
        }
    } catch {
        // Ignore sessionStorage errors.
    }
    return false;
}

function formatErrorInfo(error: unknown): { title: string; summary: string; detail: string; isVersionMismatch: boolean } {
    if (isChunkLoadError(error)) {
        return {
            title: "站点已更新至最新版本",
            summary: "当前页面停留在旧版本缓存，需要刷新一下以加载最新的页面资源，你的本地作品与云端数据不会丢失。",
            detail: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
            isVersionMismatch: true,
        };
    }

    if (isRouteErrorResponse(error)) {
        return {
            title: `页面加载异常（${error.status}）`,
            summary: error.statusText || "当前页面暂时无法正常展示，你可以尝试重新加载或返回首页。",
            detail: typeof error.data === "string" ? error.data : JSON.stringify(error.data ?? {}, null, 2),
            isVersionMismatch: false,
        };
    }

    if (error instanceof Error) {
        return {
            title: "页面遇到意外异常",
            summary: "为了防止画面白屏，系统已自动拦截本次异常。你的云端数据与本地草稿已安全保留，点击下方按钮即可恢复。",
            detail: [error.name ? `${error.name}: ${error.message}` : error.message, error.stack].filter(Boolean).join("\n\n"),
            isVersionMismatch: false,
        };
    }

    return {
        title: "页面遇到意外异常",
        summary: "为了防止画面白屏，系统已自动拦截本次异常。点击下方按钮重新加载即可恢复使用。",
        detail: typeof error === "string" ? error : JSON.stringify(error ?? "Unknown error", null, 2),
        isVersionMismatch: false,
    };
}

function ErrorFallbackView({
    error,
    onRetry,
    compact = false,
}: {
    error: unknown;
    onRetry?: () => void;
    compact?: boolean;
}) {
    const [detailOpen, setDetailOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const info = formatErrorInfo(error);

    const handleCopy = () => {
        const text = `[${new Date().toISOString()}] ${window.location.href}\n${info.detail}`;
        void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
        });
    };

    const handleResetUiAndReload = () => {
        try {
            window.localStorage.removeItem("infinite-canvas:sidebar_state_v2");
            window.localStorage.removeItem("canvas-image-quick-tools-v7");
            window.localStorage.removeItem("canvas-image-quick-tools-v8");
        } catch {
            // Ignore storage errors.
        }
        window.location.href = "/";
    };

    return (
        <main
            className={
                compact
                    ? "flex h-full min-h-[360px] w-full items-center justify-center bg-background p-6 text-foreground"
                    : "flex min-h-dvh w-full items-center justify-center bg-background p-6 text-foreground"
            }
        >
            <div className="w-full max-w-lg rounded-3xl border border-border bg-card p-7 shadow-sm sm:p-8">
                <div className="flex items-start gap-3.5">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-secondary text-foreground">
                        <AlertTriangle className="size-5" />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                        <h1 className="text-lg font-semibold tracking-tight text-foreground">{info.title}</h1>
                        <p className="text-sm leading-6 text-muted-foreground">{info.summary}</p>
                    </div>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={() => {
                            if (info.isVersionMismatch || !onRetry) {
                                window.location.reload();
                            } else {
                                onRetry();
                            }
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold text-background transition hover:opacity-90"
                    >
                        <RefreshCw className="size-4" />
                        <span>{info.isVersionMismatch ? "立即刷新到最新版" : onRetry ? "尝试恢复当前页" : "重新加载页面"}</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => {
                            window.location.href = "/";
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-border bg-secondary/60 px-4 text-sm font-medium text-foreground transition hover:bg-accent"
                    >
                        <Home className="size-4" />
                        <span>返回首页</span>
                    </button>

                    {!info.isVersionMismatch ? (
                        <button
                            type="button"
                            onClick={handleResetUiAndReload}
                            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
                            title="仅重置界面面板偏好，不会删除云端账号与作品"
                        >
                            <RotateCcw className="size-3.5" />
                            <span>重置界面偏好</span>
                        </button>
                    ) : null}
                </div>

                {info.detail ? (
                    <div className="mt-5 border-t border-border/80 pt-4">
                        <div className="flex items-center justify-between gap-2">
                            <button
                                type="button"
                                onClick={() => setDetailOpen((prev) => !prev)}
                                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
                            >
                                <span>{detailOpen ? "收起技术错误详情" : "查看技术错误详情"}</span>
                                {detailOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                            </button>
                            <button
                                type="button"
                                onClick={handleCopy}
                                className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
                            >
                                <Copy className="size-3" />
                                <span>{copied ? "已复制" : "复制报错信息"}</span>
                            </button>
                        </div>

                        {detailOpen ? (
                            <pre className="thin-scrollbar mt-2.5 max-h-48 overflow-auto rounded-xl border border-border bg-secondary/50 p-3 font-mono text-[11px] leading-5 text-muted-foreground whitespace-pre-wrap break-all">
                                {info.detail}
                            </pre>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </main>
    );
}

type BoundaryProps = {
    children: ReactNode;
    compact?: boolean;
};

type BoundaryState = {
    error: Error | null;
};

export class AppErrorBoundary extends Component<BoundaryProps, BoundaryState> {
    state: BoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): BoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        if (tryAutoReloadOnChunkError(error)) return;
        console.error("[AppErrorBoundary]", error, info.componentStack);
    }

    render() {
        if (this.state.error) {
            return (
                <ErrorFallbackView
                    error={this.state.error}
                    compact={this.props.compact}
                    onRetry={() => this.setState({ error: null })}
                />
            );
        }
        return this.props.children;
    }
}

export function RouteErrorFallback({ compact = false }: { compact?: boolean }) {
    const error = useRouteError();
    tryAutoReloadOnChunkError(error);
    return <ErrorFallbackView error={error} compact={compact} />;
}
