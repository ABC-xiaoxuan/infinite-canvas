import { Drawer } from "antd";
import { Home, Settings2, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

type MobileNavDrawerProps = {
    open: boolean;
    activeToolSlug?: NavigationToolSlug;
    onClose: () => void;
};

export function MobileNavDrawer({ open, activeToolSlug, onClose }: MobileNavDrawerProps) {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const user = useUserStore((state) => state.user);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const isHome = pathname === "/";
    const isAdminPage = pathname.startsWith("/admin");

    return (
        <Drawer title={t("topNav.navigation")} placement="left" width={268} open={open} onClose={onClose} rootClassName="md:hidden">
            <div className="space-y-1">
                <Link
                    to="/"
                    onClick={onClose}
                    className={cn(
                        "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                        isHome ? "bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                    )}
                >
                    <Home className="size-4" />
                    <span>首页</span>
                </Link>

                {navigationTools
                    .filter((tool) => tool.slug !== "config")
                    .map((tool) => {
                        const Icon = tool.icon;
                        const active = tool.slug === activeToolSlug;
                        return (
                            <Link
                                key={tool.slug}
                                to={`/${tool.slug}`}
                                onClick={onClose}
                                className={cn(
                                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                                    active ? "bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                                )}
                            >
                                <Icon className="size-4" />
                                <span>{t(`navigation.${tool.slug}`)}</span>
                            </Link>
                        );
                    })}

                <div className="mt-2 border-t border-border pt-2">
                    <button
                        type="button"
                        onClick={() => {
                            onClose();
                            openConfigDialog(false);
                        }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                        <Settings2 className="size-4" />
                        <span>{t("navigation.config")}</span>
                    </button>

                    {user?.role === "admin" ? (
                        <Link
                            to="/admin"
                            onClick={onClose}
                            className={cn(
                                "mt-1 flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                                isAdminPage ? "bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                            )}
                        >
                            <ShieldCheck className="size-4" />
                            <span>{t("admin.title")}</span>
                        </Link>
                    ) : null}
                </div>
            </div>
        </Drawer>
    );
}
