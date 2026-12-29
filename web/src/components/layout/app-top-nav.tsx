import { useState } from "react";
import { Tooltip } from "antd";
import { Home, Menu, PanelLeftClose, PanelLeftOpen, Settings2, ShieldCheck } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { AppConfigModal } from "@/components/layout/app-config-modal";
import { AuthActionButton } from "@/components/layout/auth-action-button";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { VersionReleaseModal } from "@/components/layout/version-release-modal";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { changeAppLocale, type AppLocale } from "@/i18n";
import { cn } from "@/lib/utils";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

const PRIMARY_NAV_SLUGS: NavigationToolSlug[] = ["canvas", "suites", "ecom", "wedding", "batch", "image", "video"];
const LIBRARY_NAV_SLUGS: NavigationToolSlug[] = ["prompts", "assets"];
const SIDEBAR_STATE_KEY = "infinite-canvas:sidebar_state_v2";

function readInitialExpanded(): boolean {
    try {
        return window.localStorage.getItem(SIDEBAR_STATE_KEY) !== "collapsed";
    } catch {
        return true;
    }
}

/**
 * 工作室极简导航骨架：
 * - 桌面端（md+）：支持在 64px 极简图标栏 ↔ 216px 完整图文侧栏间一键展开/收起；
 * - 移动端（<md）：紧凑 48px 顶部单行栏 + 抽屉导航；
 * - 进入具体画布编辑页（/canvas/:id）时自动隐藏以保持 100% 全屏沉浸画布。
 */
export function AppTopNav() {
    const { i18n, t } = useTranslation();
    const { pathname } = useLocation();
    const user = useUserStore((state) => state.user);
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const [expanded, setExpanded] = useState<boolean>(readInitialExpanded);

    const toggleExpanded = () => {
        setExpanded((prev) => {
            const next = !prev;
            try {
                window.localStorage.setItem(SIDEBAR_STATE_KEY, next ? "expanded" : "collapsed");
            } catch {
                // Ignore storage errors.
            }
            return next;
        });
    };

    const hideNav = /^\/canvas\/[^/]+/.test(pathname);
    const slug = pathname.split("/").filter(Boolean)[0];
    const isHome = pathname === "/";
    const isAdminPage = slug === "admin";
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;

    const toolMap = new Map(navigationTools.map((tool) => [tool.slug, tool]));
    const primaryNavTools = PRIMARY_NAV_SLUGS.map((s) => toolMap.get(s)).filter((item): item is (typeof navigationTools)[number] => Boolean(item));
    const libraryNavTools = LIBRARY_NAV_SLUGS.map((s) => toolMap.get(s)).filter((item): item is (typeof navigationTools)[number] => Boolean(item));

    const locale = i18n.resolvedLanguage as AppLocale;
    const nextLocale = locale === "zh-CN" ? "en-US" : "zh-CN";
    const languageLabel = t("topNav.switchLanguage", { language: t(nextLocale === "zh-CN" ? "locale.zhCN" : "locale.enUS") });

    const navItemClass = (active: boolean) =>
        cn(
            "flex h-10 shrink-0 items-center rounded-xl transition-all duration-150",
            expanded ? "w-full gap-2.5 px-3 text-[13px] font-medium" : "size-10 justify-center",
            active
                ? "!bg-foreground !text-background shadow-xs"
                : "!text-muted-foreground hover:!bg-accent hover:!text-foreground",
        );

    const utilBtnClass = cn(
        "inline-flex h-9 shrink-0 cursor-pointer items-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4",
        expanded ? "w-full gap-2.5 px-3 text-xs font-medium" : "size-9 justify-center",
    );

    const wrapTip = (title: string, node: React.ReactNode) =>
        expanded ? (
            <>{node}</>
        ) : (
            <Tooltip title={title} placement="right" mouseEnterDelay={0.05}>
                <span className="inline-flex">{node}</span>
            </Tooltip>
        );

    return (
        <>
            {!hideNav ? (
                <>
                    {/* 桌面端：可一键展开/收起的极简工作室侧边栏（64px ↔ 216px） */}
                    <aside
                        className={cn(
                            "hidden h-dvh shrink-0 flex-col justify-between border-r border-sidebar-border bg-sidebar py-3.5 transition-[width] duration-200 ease-out md:flex",
                            expanded ? "w-[216px] px-3" : "w-16 items-center px-2",
                        )}
                    >
                        <div className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto hide-scrollbar", expanded ? "w-full" : "items-center")}>
                            {/* 顶部品牌标 + 展开/收起触发器 */}
                            <div className={cn("mb-1 flex items-center", expanded ? "w-full justify-between px-1" : "flex-col gap-2")}>
                                <Link
                                    to="/"
                                    aria-label={t("meta.title")}
                                    className={cn(
                                        "flex items-center gap-2.5 !text-foreground transition hover:opacity-85",
                                        !expanded && "justify-center",
                                    )}
                                >
                                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
                                        <span
                                            className="size-4.5 bg-current"
                                            style={{
                                                mask: "url(/logo.svg) center / contain no-repeat",
                                                WebkitMask: "url(/logo.svg) center / contain no-repeat",
                                            }}
                                        />
                                    </span>
                                    {expanded ? <span className="truncate text-sm font-semibold tracking-tight">{t("meta.title")}</span> : null}
                                </Link>

                                <Tooltip title={expanded ? "收起侧边栏" : "展开侧边栏"} placement="right" mouseEnterDelay={0.05}>
                                    <button
                                        type="button"
                                        onClick={toggleExpanded}
                                        aria-label={expanded ? "收起侧边栏" : "展开侧边栏"}
                                        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                                    >
                                        {expanded ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                                    </button>
                                </Tooltip>
                            </div>

                            {/* 主导航区 */}
                            <nav className={cn("flex flex-col gap-1", expanded ? "w-full" : "items-center")} aria-label="主导航">
                                {wrapTip(
                                    "首页",
                                    <Link to="/" className={navItemClass(isHome)} aria-label="首页">
                                        <Home className="size-[18px] shrink-0" />
                                        {expanded ? <span className="truncate">首页</span> : null}
                                    </Link>,
                                )}

                                {primaryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    const label = t(`navigation.${tool.slug}`);
                                    return (
                                        <div key={tool.slug} className={expanded ? "w-full" : undefined}>
                                            {wrapTip(
                                                label,
                                                <Link to={`/${tool.slug}`} className={navItemClass(active)} aria-label={label}>
                                                    <Icon className="size-[18px] shrink-0" />
                                                    {expanded ? <span className="truncate">{label}</span> : null}
                                                </Link>,
                                            )}
                                        </div>
                                    );
                                })}

                                <span className={cn("my-1.5 h-px bg-border", expanded ? "w-full" : "w-6")} />

                                {libraryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    const label = t(`navigation.${tool.slug}`);
                                    return (
                                        <div key={tool.slug} className={expanded ? "w-full" : undefined}>
                                            {wrapTip(
                                                label,
                                                <Link to={`/${tool.slug}`} className={navItemClass(active)} aria-label={label}>
                                                    <Icon className="size-[18px] shrink-0" />
                                                    {expanded ? <span className="truncate">{label}</span> : null}
                                                </Link>,
                                            )}
                                        </div>
                                    );
                                })}

                                {user?.role === "admin"
                                    ? wrapTip(
                                          t("admin.title"),
                                          <Link to="/admin" className={navItemClass(isAdminPage)} aria-label={t("admin.title")}>
                                              <ShieldCheck className="size-[18px] shrink-0" />
                                              {expanded ? <span className="truncate">{t("admin.title")}</span> : null}
                                          </Link>,
                                      )
                                    : null}
                            </nav>
                        </div>

                        {/* 底部工具与账号区 */}
                        <div className={cn("mt-2 flex flex-col gap-1 border-t border-border/70 pt-2.5", expanded ? "w-full" : "items-center")}>
                            {wrapTip(
                                t("navigation.config"),
                                <button
                                    type="button"
                                    className={utilBtnClass}
                                    onClick={() => openConfigDialog(false)}
                                    aria-label={t("navigation.config")}
                                >
                                    <Settings2 className="size-4 shrink-0" />
                                    {expanded ? <span className="truncate">{t("navigation.config")}</span> : null}
                                </button>,
                            )}

                            {expanded ? (
                                <div className="flex items-center justify-between gap-1 px-1 py-0.5">
                                    <div className="flex items-center gap-1">
                                        <AnimatedThemeToggler
                                            theme={theme}
                                            onThemeChange={setTheme}
                                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground [&_svg]:size-4"
                                            aria-label={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")}
                                            title={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")}
                                        />
                                        <button
                                            type="button"
                                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-[11px] font-semibold text-muted-foreground transition hover:bg-accent hover:text-foreground"
                                            onClick={() => void changeAppLocale(nextLocale)}
                                            aria-label={languageLabel}
                                            title={languageLabel}
                                        >
                                            {locale === "zh-CN" ? "中" : "EN"}
                                        </button>
                                    </div>
                                    <VersionReleaseModal className="cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground" />
                                </div>
                            ) : (
                                <>
                                    <Tooltip title={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")} placement="right" mouseEnterDelay={0.05}>
                                        <span className="inline-flex">
                                            <AnimatedThemeToggler
                                                theme={theme}
                                                onThemeChange={setTheme}
                                                className={utilBtnClass}
                                                aria-label={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")}
                                            />
                                        </span>
                                    </Tooltip>
                                    <Tooltip title={languageLabel} placement="right" mouseEnterDelay={0.05}>
                                        <button
                                            type="button"
                                            className={`${utilBtnClass} text-[11px] font-semibold tracking-tight`}
                                            onClick={() => void changeAppLocale(nextLocale)}
                                            aria-label={languageLabel}
                                        >
                                            {locale === "zh-CN" ? "中" : "EN"}
                                        </button>
                                    </Tooltip>
                                    <Tooltip title={t("version.viewUpdates")} placement="right" mouseEnterDelay={0.05}>
                                        <span className="inline-flex">
                                            <VersionReleaseModal className="mb-1 cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground" />
                                        </span>
                                    </Tooltip>
                                </>
                            )}

                            <div className={expanded ? "mt-1 w-full" : "mt-0.5"}>
                                {expanded ? (
                                    <AuthActionButton variant="rail-expanded" />
                                ) : (
                                    <Tooltip
                                        title={user ? `${user.username}（${user.role === "admin" ? t("auth.roleAdmin") : t("auth.roleUser")}）` : t("auth.loginAction")}
                                        placement="right"
                                        mouseEnterDelay={0.05}
                                    >
                                        <span className="inline-flex">
                                            <AuthActionButton variant="rail" />
                                        </span>
                                    </Tooltip>
                                )}
                            </div>
                        </div>
                    </aside>

                    {/* 移动端：紧凑 48px 顶部单行栏 */}
                    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between border-b border-border bg-background/85 px-3 backdrop-blur-xl md:hidden">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
                                onClick={() => setMobileNavOpen(true)}
                                aria-label={t("topNav.openMenu")}
                            >
                                <Menu className="size-5" />
                            </button>
                            <Link to="/" className="flex items-center gap-2 text-sm font-semibold !text-foreground">
                                <span
                                    className="size-4 shrink-0 bg-current"
                                    style={{
                                        mask: "url(/logo.svg) center / contain no-repeat",
                                        WebkitMask: "url(/logo.svg) center / contain no-repeat",
                                    }}
                                />
                                <span>{t("meta.title")}</span>
                            </Link>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <AnimatedThemeToggler
                                theme={theme}
                                onThemeChange={setTheme}
                                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground [&_svg]:size-4"
                                aria-label={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")}
                            />
                            <AuthActionButton />
                        </div>
                    </header>
                </>
            ) : null}

            <MobileNavDrawer open={mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
            <AppConfigModal />
        </>
    );
}
