import React from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "streamdown/styles.css";
import "./styles/globals.css";
import { RouterProvider } from "react-router-dom";

import { AppErrorBoundary, tryAutoReloadOnChunkError } from "@/components/layout/app-error-boundary";
import { AppProviders } from "@/components/layout/app-providers";
import "@/i18n";
import { initAnalytics } from "@/lib/analytics";
import { router } from "@/router";

initAnalytics();

// 站点热部署后若浏览器缓存的旧页请求到已更新分包，自动安全刷新一次，避免白屏。
window.addEventListener("vite:preloadError", (event) => {
    const payload = event.payload ?? "Failed to fetch dynamically imported module";
    if (tryAutoReloadOnChunkError(payload)) {
        event.preventDefault();
    }
});

document.body.style.fontFamily = '"SF Pro Display","SF Pro Text","PingFang SC","Microsoft YaHei","Helvetica Neue",sans-serif';

createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <AppErrorBoundary>
            <AppProviders>
                <RouterProvider router={router} />
            </AppProviders>
        </AppErrorBoundary>
    </React.StrictMode>,
);
