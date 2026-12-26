import { useState } from "react";
import { Tooltip } from "antd";
import { Home, Menu, Settings2, ShieldCheck } from "lucide-react";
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

const PRIMARY_NAV_SLUGS: NavigationToolSlug[] = ["canvas", "ecom", "batch", "image", "video"];
const LIBRARY_NAV_SLUGS: NavigationToolSlug[] = ["prompts", "assets"];

/**
 * 工作室极简导航骨架：
 * - 桌面端（md+）：左侧固定 64px 单色图标窄栏（对标 Lovart / Krea），底部沉底账号、设置与主题切换；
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

    const railBtnClass = (active: boolean) =>
        cn(
            "inline-flex size-10 shrink-0 items-center justify-center rounded-xl transition-all duration-150",
            active
                ? "bg-foreground !text-background shadow-xs"
                : "!text-muted-foreground hover:bg-accent hover:!text-foreground",
        );

    const utilBtnClass =
        "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4";

    return (
        <>
            {!hideNav ? (
                <>
                    {/* 桌面端：左侧 64px 极简工作室窄栏 */}
                    <aside className="hidden h-dvh w-16 shrink-0 flex-col items-center justify-between border-r border-sidebar-border bg-sidebar py-3.5 md:flex">
                        <div className="flex flex-col items-center gap-2">
                            <Tooltip title={t("meta.title")} placement="right" mouseEnterDelay={0.2}>
                                <Link
                                    to="/"
                                    aria-label={t("meta.title")}
                                    className="mb-2 flex size-10 items-center justify-center rounded-xl bg-foreground !text-background transition hover:opacity-85"
                                >
                                    <span
                                        className="size-5 bg-current"
                                        style={{
                                            mask: "url(/logo.svg) center / contain no-repeat",
                                            WebkitMask: "url(/logo.svg) center / contain no-repeat",
                                        }}
                                    />
                                </Link>
                            </Tooltip>

                            <nav className="flex flex-col items-center gap-1.5" aria-label="主导航">
                                <Tooltip title="首页" placement="right" mouseEnterDelay={0.15}>
                                    <Link to="/" className={railBtnClass(isHome)} aria-label="首页">
                                        <Home className="size-[18px]" />
                                    </Link>
                                </Tooltip>

                                {primaryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    const label = t(`navigation.${tool.slug}`);
                                    return (
                                        <Tooltip key={tool.slug} title={label} placement="right" mouseEnterDelay={0.15}>
                                            <Link to={`/${tool.slug}`} className={railBtnClass(active)} aria-label={label}>
                                                <Icon className="size-[18px]" />
                                            </Link>
                                        </Tooltip>
                                    );
                                })}

                                <span className="my-1.5 h-px w-6 bg-border" />

                                {libraryNavTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    const label = t(`navigation.${tool.slug}`);
                                    return (
                                        <Tooltip key={tool.slug} title={label} placement="right" mouseEnterDelay={0.15}>
                                            <Link to={`/${tool.slug}`} className={railBtnClass(active)} aria-label={label}>
                                                <Icon className="size-[18px]" />
                                            </Link>
                                        </Tooltip>
                                    );
                                })}

                                {user?.role === "admin" ? (
                                    <Tooltip title={t("admin.title")} placement="right" mouseEnterDelay={0.15}>
                                        <Link to="/admin" className={railBtnClass(isAdminPage)} aria-label={t("admin.title")}>
                                            <ShieldCheck className="size-[18px]" />
                                        </Link>
                                    </Tooltip>
                                ) : null}
                            </nav>
                        </div>

                        <div className="flex flex-col items-center gap-1.5">
                            <Tooltip title={t("navigation.config")} placement="right" mouseEnterDelay={0.15}>
                                <button
                                    type="button"
                                    className={utilBtnClass}
                                    onClick={() => openConfigDialog(false)}
                                    aria-label={t("navigation.config")}
                                >
                                    <Settings2 className="size-4" />
                                </button>
                            </Tooltip>

                            <Tooltip title={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")} placement="right" mouseEnterDelay={0.15}>
                                <span>
                                    <AnimatedThemeToggler
                                        theme={theme}
                                        onThemeChange={setTheme}
                                        className={utilBtnClass}
                                        aria-label={t(theme === "dark" ? "topNav.lightTheme" : "topNav.darkTheme")}
                                    />
                                </span>
                            </Tooltip>

                            <Tooltip title={languageLabel} placement="right" mouseEnterDelay={0.15}>
                                <button
                                    type="button"
                                    className={`${utilBtnClass} text-[11px] font-semibold tracking-tight`}
                                    onClick={() => void changeAppLocale(nextLocale)}
                                    aria-label={languageLabel}
                                >
                                    {locale === "zh-CN" ? "中" : "EN"}
                                </button>
                            </Tooltip>

                            <VersionReleaseModal className="mb-1 cursor-pointer rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground" />

                            <AuthActionButton variant="rail" />
                        </div>
                    </aside>

                    {/* 移动端：紧凑 48px 顶部单行栏 */}
                    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center justify-between border-b border-border bg-background/85 px-3 backdrop-blur-xl md:hidden">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground"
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
