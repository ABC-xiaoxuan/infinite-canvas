import { Drawer } from "antd";
import { ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { cn } from "@/lib/utils";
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
    const isAdminPage = pathname.startsWith("/admin");

    return (
        <Drawer title={t("topNav.navigation")} placement="left" size={280} open={open} onClose={onClose} className="md:hidden">
            <div className="space-y-1">
                {navigationTools.map((tool) => {
                    const Icon = tool.icon;
                    const active = tool.slug === activeToolSlug;
                    return (
                        <Link
                            key={tool.slug}
                            to={`/${tool.slug}`}
                            onClick={onClose}
                            className={cn(
                                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                                active ? "bg-secondary font-semibold !text-foreground" : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                            )}
                        >
                            <Icon className={cn("size-4", active && "text-primary")} />
                            <span>{t(`navigation.${tool.slug}`)}</span>
                        </Link>
                    );
                })}

                {user?.role === "admin" ? (
                    <div className="mt-2 border-t border-border pt-2">
                        <Link
                            to="/admin"
                            onClick={onClose}
                            className={cn(
                                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                                isAdminPage ? "bg-secondary font-semibold !text-foreground" : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                            )}
                        >
                            <ShieldCheck className={cn("size-4", isAdminPage && "text-primary")} />
                            <span>{t("admin.title")}</span>
                        </Link>
                    </div>
                ) : null}
            </div>
        </Drawer>
    );
}
