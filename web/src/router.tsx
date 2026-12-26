import { lazy, Suspense, type ReactNode } from "react";
import { createBrowserRouter, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import { AuthGate } from "@/components/layout/auth-gate";
import UserLayout from "@/layouts/user-layout";
import HomePage from "@/pages/home";

const ImagePage = lazy(() => import("@/pages/image"));
const VideoPage = lazy(() => import("@/pages/video"));
const BatchPage = lazy(() => import("@/pages/batch"));
const SuitesPlazaPage = lazy(() => import("@/pages/suites"));
const EcomSuitePage = lazy(() => import("@/pages/ecom"));
const AssetsPage = lazy(() => import("@/pages/assets"));
const PromptsPage = lazy(() => import("@/pages/prompts"));
const CanvasPage = lazy(() => import("@/pages/canvas"));
const CanvasProjectPage = lazy(() => import("@/pages/canvas/project"));
const AdminPage = lazy(() => import("@/pages/admin"));
const ConfigPage = lazy(() => import("@/pages/config"));
const LoginPage = lazy(() => import("@/pages/auth/login"));
const NotFound = lazy(() => import("@/pages/not-found"));

function RouteFallback() {
    return (
        <div className="flex h-full min-h-[240px] w-full items-center justify-center bg-background text-muted-foreground">
            <div className="size-6 animate-spin rounded-full border-2 border-border border-t-foreground" aria-label="加载中" />
        </div>
    );
}

function withSuspense(node: ReactNode) {
    return <Suspense fallback={<RouteFallback />}>{node}</Suspense>;
}

export const router = createBrowserRouter([
    {
        element: (
            <AuthGate>
                <UserLayout>
                    <AnalyticsTracker />
                    <Outlet />
                </UserLayout>
            </AuthGate>
        ),
        children: [
            { path: "/", element: <HomePage /> },
            { path: "/image", element: withSuspense(<ImagePage />) },
            { path: "/video", element: withSuspense(<VideoPage />) },
            { path: "/batch", element: withSuspense(<BatchPage />) },
            { path: "/suites", element: withSuspense(<SuitesPlazaPage />) },
            { path: "/ecom", element: withSuspense(<EcomSuitePage />) },
            { path: "/assets", element: withSuspense(<AssetsPage />) },
            { path: "/prompts", element: withSuspense(<PromptsPage />) },
            { path: "/canvas", element: withSuspense(<CanvasPage />) },
            { path: "/canvas/:id", element: withSuspense(<CanvasProjectPage />) },
            { path: "/config", element: withSuspense(<ConfigPage />) },
            { path: "/admin", element: withSuspense(<AdminPage />) },
        ],
    },
    { path: "/login", element: withSuspense(<LoginPage />) },
    { path: "*", element: withSuspense(<NotFound />) },
]);
