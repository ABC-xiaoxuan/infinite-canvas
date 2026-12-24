import { useEffect, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Spin } from "antd";

import { useUserStore } from "@/stores/use-user-store";

/** Silently hydrates auth status on startup; only strictly gates /admin, letting normal pages open directly. */
export function AuthGate({ children }: { children: ReactNode }) {
    const { user, authChecked, checkAuth } = useUserStore();
    const navigate = useNavigate();
    const location = useLocation();
    const requiresAuth = location.pathname.startsWith("/admin");

    useEffect(() => {
        if (!authChecked) {
            void checkAuth();
        }
    }, [authChecked, checkAuth]);

    useEffect(() => {
        if (requiresAuth && authChecked && !user) {
            navigate(`/login?from=${encodeURIComponent(location.pathname)}`, { replace: true, state: { from: location.pathname } });
        }
    }, [requiresAuth, authChecked, user, location.pathname, navigate]);

    if (requiresAuth && (!authChecked || !user)) {
        return (
            <div className="flex h-dvh items-center justify-center bg-background">
                <Spin size="large" />
            </div>
        );
    }

    return <>{children}</>;
}
