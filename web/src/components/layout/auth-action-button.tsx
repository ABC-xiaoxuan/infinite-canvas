import type { CSSProperties } from "react";
import { App, Dropdown } from "antd";
import type { MenuProps } from "antd";
import { LogIn, LogOut, ShieldCheck, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

type AuthActionButtonProps = {
    variant?: "default" | "canvas";
    className?: string;
};

/** 左上角登录 / 账号菜单入口：未登录时直接跳转登录页，已登录时显示当前账号并支持管理后台/退出登录。 */
export function AuthActionButton({ variant = "default", className }: AuthActionButtonProps) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const user = useUserStore((state) => state.user);
    const logout = useUserStore((state) => state.logout);
    const theme = useThemeStore((state) => state.theme);
    const canvasTheme = canvasThemes[theme];

    const style: CSSProperties | undefined = variant === "canvas" ? { color: canvasTheme.node.text } : undefined;

    if (!user) {
        const from = `${location.pathname}${location.search}`;
        const loginUrl = from && from !== "/" && !from.startsWith("/login") ? `/login?from=${encodeURIComponent(from)}` : "/login";

        return (
            <button
                type="button"
                style={style}
                onClick={() => navigate(loginUrl)}
                className={cn(
                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-stone-300 bg-stone-950 px-3 text-xs font-medium text-white transition hover:bg-stone-800 dark:border-stone-700 dark:bg-stone-100 dark:text-stone-950 dark:hover:bg-stone-200",
                    variant === "canvas" && "border-black/15 bg-black/5 text-current hover:bg-black/10 dark:border-white/15 dark:bg-white/10 dark:hover:bg-white/20",
                    className,
                )}
            >
                <LogIn className="size-3.5" />
                <span>{t("auth.loginAction")}</span>
            </button>
        );
    }

    const items: MenuProps["items"] = [
        {
            key: "profile",
            disabled: true,
            label: (
                <div className="flex flex-col">
                    <span className="text-xs font-medium text-foreground">{user.username}</span>
                    <span className="text-[11px] text-muted-foreground">{user.role === "admin" ? t("auth.roleAdmin") : t("auth.roleUser")}</span>
                </div>
            ),
        },
        { type: "divider" },
        ...(user.role === "admin"
            ? [
                  {
                      key: "admin",
                      icon: <ShieldCheck className="size-4" />,
                      label: t("admin.title"),
                      onClick: () => navigate("/admin"),
                  },
              ]
            : []),
        {
            key: "logout",
            danger: true,
            icon: <LogOut className="size-4" />,
            label: t("auth.logoutAction"),
            onClick: () => {
                void logout().then(() => {
                    message.success(t("auth.logoutSuccess"));
                    if (location.pathname.startsWith("/admin")) {
                        navigate("/", { replace: true });
                    }
                });
            },
        },
    ];

    return (
        <Dropdown trigger={["click"]} placement="bottomLeft" menu={{ items }}>
            <button
                type="button"
                style={style}
                className={cn(
                    "inline-flex h-8 max-w-36 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-stone-200 bg-stone-100/80 px-2.5 text-xs font-medium text-stone-800 transition hover:bg-stone-200/80 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-100 dark:hover:bg-stone-700/80",
                    variant === "canvas" && "border-black/15 bg-black/5 text-current hover:bg-black/10 dark:border-white/15 dark:bg-white/10 dark:hover:bg-white/20",
                    className,
                )}
                title={user.username}
            >
                <User className="size-3.5 shrink-0" />
                <span className="truncate">{user.username}</span>
            </button>
        </Dropdown>
    );
}
