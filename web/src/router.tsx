import { lazy, Suspense, type ReactNode } from "react";
import { createBrowserRouter, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import { AppErrorBoundary, RouteErrorFallback } from "@/components/layout/app-error-boundary";
import { AuthGate } from "@/components/layout/auth-gate";
import UserLayout from "@/layouts/user-layout";
import HomePage from "@/pages/home";

const ImagePage = lazy(() => import("@/pages/image"));
const VideoPage = lazy(() => import("@/pages/video"));
const BatchPage = lazy(() => import("@/pages/batch"));
const SuitesPlazaPage = lazy(() => import("@/pages/suites"));
const EcomSuitePage = lazy(() => import("@/pages/ecom"));
const WeddingStudioPage = lazy(() => import("@/pages/wedding"));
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
    return (
        <AppErrorBoundary compact>
            <Suspense fallback={<RouteFallback />}>{node}</Suspense>
        </AppErrorBoundary>
    );
}

export const router = createBrowserRouter([
    {
        errorElement: <RouteErrorFallback />,
        element: (
            <AuthGate>
                <UserLayout>
                    <AnalyticsTracker />
                    <Outlet />
                </UserLayout>
            </AuthGate>
        ),
        children: [
            { path: "/", element: withSuspense(<HomePage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/image", element: withSuspense(<ImagePage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/video", element: withSuspense(<VideoPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/batch", element: withSuspense(<BatchPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/suites", element: withSuspense(<SuitesPlazaPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/ecom", element: withSuspense(<EcomSuitePage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/wedding", element: withSuspense(<WeddingStudioPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/assets", element: withSuspense(<AssetsPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/prompts", element: withSuspense(<PromptsPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/canvas", element: withSuspense(<CanvasPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/canvas/:id", element: withSuspense(<CanvasProjectPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/config", element: withSuspense(<ConfigPage />), errorElement: <RouteErrorFallback compact /> },
            { path: "/admin", element: withSuspense(<AdminPage />), errorElement: <RouteErrorFallback compact /> },
        ],
    },
    { path: "/login", element: withSuspense(<LoginPage />), errorElement: <RouteErrorFallback /> },
    { path: "*", element: withSuspense(<NotFound />), errorElement: <RouteErrorFallback /> },
]);
