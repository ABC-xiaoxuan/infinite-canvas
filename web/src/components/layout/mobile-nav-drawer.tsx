import { Drawer } from "antd";
import { Globe, Home, Settings2, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { VersionReleaseModal } from "@/components/layout/version-release-modal";
import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { changeAppLocale, type AppLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

const PRIMARY_SLUGS: NavigationToolSlug[] = ["canvas", "suites", "ecom", "wedding", "batch", "image", "video"];
const LIBRARY_SLUGS: NavigationToolSlug[] = ["prompts", "assets"];

type MobileNavDrawerProps = {
    open: boolean;
    activeToolSlug?: NavigationToolSlug;
    onClose: () => void;
};

export function MobileNavDrawer({ open, activeToolSlug, onClose }: MobileNavDrawerProps) {
    const { i18n, t } = useTranslation();
    const { pathname } = useLocation();
    const user = useUserStore((state) => state.user);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const isHome = pathname === "/";
    const isAdminPage = pathname.startsWith("/admin");

    const toolMap = new Map(navigationTools.map((tool) => [tool.slug, tool]));
    const primaryTools = PRIMARY_SLUGS.map((s) => toolMap.get(s)).filter((item): item is (typeof navigationTools)[number] => Boolean(item));
    const libraryTools = LIBRARY_SLUGS.map((s) => toolMap.get(s)).filter((item): item is (typeof navigationTools)[number] => Boolean(item));

    const locale = i18n.resolvedLanguage as AppLocale;
    const nextLocale = locale === "zh-CN" ? "en-US" : "zh-CN";
    const languageLabel = t("topNav.switchLanguage", { language: t(nextLocale === "zh-CN" ? "locale.zhCN" : "locale.enUS") });

    return (
        <Drawer title={t("topNav.navigation")} placement="left" width={268} open={open} onClose={onClose} rootClassName="md:hidden">
            <div className="flex h-full flex-col justify-between gap-4">
                <div className="space-y-1">
                    <Link
                        to="/"
                        onClick={onClose}
                        className={cn(
                            "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                            isHome ? "!bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:!bg-accent hover:!text-foreground",
                        )}
                    >
                        <Home className="size-4" />
                        <span>首页</span>
                    </Link>

                    {primaryTools.map((tool) => {
                        const Icon = tool.icon;
                        const active = tool.slug === activeToolSlug;
                        return (
                            <Link
                                key={tool.slug}
                                to={`/${tool.slug}`}
                                onClick={onClose}
                                className={cn(
                                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition",
                                    active ? "!bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:!bg-accent hover:!text-foreground",
                                )}
                            >
                                <Icon className="size-4" />
                                <span>{t(`navigation.${tool.slug}`)}</span>
                            </Link>
                        );
                    })}

                    <div className="my-2 border-t border-border pt-2">
                        {libraryTools.map((tool) => {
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
                    </div>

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
                                    isAdminPage ? "!bg-foreground font-semibold !text-background" : "!text-muted-foreground hover:!bg-accent hover:!text-foreground",
                                )}
                            >
                                <ShieldCheck className="size-4" />
                                <span>{t("admin.title")}</span>
                            </Link>
                        ) : null}
                    </div>
                </div>

                <div className="flex items-center justify-between border-t border-border pt-3">
                    <button
                        type="button"
                        onClick={() => void changeAppLocale(nextLocale)}
                        aria-label={languageLabel}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground"
                    >
                        <Globe className="size-3.5" />
                        <span>{locale === "zh-CN" ? "切换英文" : "Switch to 中文"}</span>
                    </button>
                    <VersionReleaseModal className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground" />
                </div>
            </div>
        </Drawer>
    );
}
