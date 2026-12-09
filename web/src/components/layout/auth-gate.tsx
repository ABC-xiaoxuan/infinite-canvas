import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Spin } from "antd";

import { useUserStore } from "@/stores/use-user-store";

/** Blocks protected routes until auth status is known; redirects to /login when signed out. */
export function AuthGate({ children }: { children: ReactNode }) {
    const { user, authChecked, checkAuth } = useUserStore();
    const navigate = useNavigate();
    const location = useLocation();
    const [checking, setChecking] = useState(!authChecked);

    useEffect(() => {
        if (authChecked) {
            setChecking(false);
            if (!user) navigate("/login", { replace: true, state: { from: location.pathname } });
            return;
        }
        void checkAuth().then((result) => {
            setChecking(false);
            if (!result) navigate("/login", { replace: true, state: { from: location.pathname } });
        });
    }, [authChecked, user]);

    if (checking || !user) {
        return (
            <div className="flex h-dvh items-center justify-center bg-background">
                <Spin size="large" />
            </div>
        );
    }
    return <>{children}</>;
}
