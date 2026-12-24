import { useEffect, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button, Spin } from "antd";
import { ShieldAlert } from "lucide-react";

import { useUserStore } from "@/stores/use-user-store";

/** Silently hydrates auth status on startup; strictly gates /admin to signed-in admins. */
export function AuthGate({ children }: { children: ReactNode }) {
    const { user, authChecked, checkAuth } = useUserStore();
    const navigate = useNavigate();
    const location = useLocation();
    const requiresAdmin = location.pathname.startsWith("/admin");

    useEffect(() => {
        if (!authChecked) {
            void checkAuth();
        }
    }, [authChecked, checkAuth]);

    useEffect(() => {
        if (requiresAdmin && authChecked && !user) {
            navigate(`/login?from=${encodeURIComponent(location.pathname)}`, { replace: true, state: { from: location.pathname } });
        }
    }, [requiresAdmin, authChecked, user, location.pathname, navigate]);

    if (requiresAdmin && (!authChecked || !user)) {
        return (
            <div className="flex h-dvh items-center justify-center bg-background">
                <Spin size="large" />
            </div>
        );
    }

    if (requiresAdmin && user && user.role !== "admin") {
        return (
            <div className="flex h-dvh items-center justify-center bg-background px-4">
                <div className="w-full max-w-sm rounded-3xl border border-border bg-card p-8 text-center shadow-lg">
                    <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400">
                        <ShieldAlert className="size-6" />
                    </div>
                    <h2 className="text-lg font-semibold text-foreground">仅管理员可访问</h2>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                        当前账号「{user.username}」为普通用户，没有管理后台权限。如需分配或管理账号，请切换管理员账号登录。
                    </p>
                    <div className="mt-6 flex items-center justify-center gap-2">
                        <Button onClick={() => navigate("/", { replace: true })}>返回首页</Button>
                    </div>
                </div>
            </div>
        );
    }

    return <>{children}</>;
}
