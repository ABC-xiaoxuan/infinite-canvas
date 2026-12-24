import { Menu, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { AppConfigModal } from "@/components/layout/app-config-modal";
import { AuthActionButton } from "@/components/layout/auth-action-button";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { cn } from "@/lib/utils";
import { useUserStore } from "@/stores/use-user-store";
import { useState } from "react";

const PRIMARY_NAV_SLUGS = new Set<NavigationToolSlug>(["canvas", "ecom", "batch", "image", "video"]);
const LIBRARY_NAV_SLUGS = new Set<NavigationToolSlug>(["prompts", "assets"]);

export function AppTopNav() {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const user = useUserStore((state) => state.user);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const hideHeader = /^\/canvas\/[^/]+/.test(pathname);
    const slug = pathname.split("/").filter(Boolean)[0];
    const isAdminPage = slug === "admin";
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;
    const primaryNavTools = navigationTools.filter((tool) => PRIMARY_NAV_SLUGS.has(tool.slug));
    const libraryNavTools = navigationTools.filter((tool) => LIBRARY_NAV_SLUGS.has(tool.slug));

    return (
        <>
            {!hideHeader ? (
                <header className="sticky top-0 z-20 h-14 shrink-0 border-b border-border bg-white/75 backdrop-blur-2xl backdrop-saturate-150 dark:bg-[#16181e]/78">
                    <div className="mx-auto flex h-full w-full max-w-[1600px] items-stretch justify-between gap-4 px-4 lg:px-6">
                        <div className="flex min-w-0 items-center">
                            <AuthActionButton className="mr-3" />
                            <span className="mr-3 hidden h-4 w-px shrink-0 bg-border sm:inline-block" />
                            <Link to="/" className="flex h-full shrink-0 items-center gap-2 text-sm font-semibold leading-none tracking-tight !text-foreground transition hover:opacity-75">
                                <span
                                    className="size-5 shrink-0 bg-current"
                                    style={{
                                        mask: "url(/logo.svg) center / contain no-repeat",
                                        WebkitMask: "url(/logo.svg) center / contain no-repeat",
                                    }}
                                />
                                <span className="text-[15px] font-semibold tracking-tight">{t("meta.title")}</span>
                            </Link>

                            <button
                                type="button"
                                className="ml-3 inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground md:hidden"
                                onClick={() => setMobileNavOpen(true)}
                                aria-label={t("topNav.openMenu")}
                                title={t("topNav.menu")}
                            >
                                <Menu className="size-5" />
                            </button>

                            <nav className="hide-scrollbar ml-6 hidden h-14 min-w-0 items-center gap-1 overflow-x-auto md:flex">
                                {primaryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    return (
                                        <Link
                                            key={tool.slug}
                                            to={`/${tool.slug}`}
                                            className={cn(
                                                "relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[13.5px] leading-none transition",
                                                active
                                                    ? "bg-secondary font-semibold !text-foreground shadow-2xs"
                                                    : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                                            )}
                                        >
                                            <Icon className={cn("size-4", active && "text-primary")} />
                                            <span className="truncate">{t(`navigation.${tool.slug}`)}</span>
                                        </Link>
                                    );
                                })}

                                <span className="mx-1.5 h-4 w-px shrink-0 bg-border" />

                                {libraryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    return (
                                        <Link
                                            key={tool.slug}
                                            to={`/${tool.slug}`}
                                            className={cn(
                                                "relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13.5px] leading-none transition",
                                                active
                                                    ? "bg-secondary font-semibold !text-foreground shadow-2xs"
                                                    : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                                            )}
                                        >
                                            <Icon className={cn("size-4", active && "text-primary")} />
                                            <span className="truncate">{t(`navigation.${tool.slug}`)}</span>
                                        </Link>
                                    );
                                })}

                                {user?.role === "admin" ? (
                                    <>
                                        <span className="mx-1.5 h-4 w-px shrink-0 bg-border" />
                                        <Link
                                            to="/admin"
                                            className={cn(
                                                "relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13.5px] leading-none transition",
                                                isAdminPage
                                                    ? "bg-secondary font-semibold !text-foreground shadow-2xs"
                                                    : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
                                            )}
                                        >
                                            <ShieldCheck className={cn("size-4", isAdminPage && "text-primary")} />
                                            <span className="truncate">{t("admin.title")}</span>
                                        </Link>
                                    </>
                                ) : null}
                            </nav>
                        </div>

                        <div className="my-auto flex h-9 min-w-0 items-center justify-end gap-2 justify-self-end whitespace-nowrap">
                            <UserStatusActions />
                        </div>
                    </div>
                </header>
            ) : null}

            <MobileNavDrawer open={mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
            <AppConfigModal />
        </>
    );
}
