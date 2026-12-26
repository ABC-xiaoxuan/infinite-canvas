import { useState, type CSSProperties } from "react";
import { App, Dropdown, Form, Input, Modal } from "antd";
import type { MenuProps } from "antd";
import { KeyRound, LogIn, LogOut, ShieldCheck, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { ApiError, serverFetch, serverJsonInit } from "@/services/api/server-client";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";

type AuthActionButtonProps = {
    variant?: "default" | "canvas" | "rail" | "rail-expanded";
    className?: string;
};

/** 登录 / 账号菜单入口：支持顶部胶囊态、画布悬浮态与左侧 64px 窄栏头像态。 */
export function AuthActionButton({ variant = "default", className }: AuthActionButtonProps) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const user = useUserStore((state) => state.user);
    const quota = useUserStore((state) => state.quota);
    const refreshQuota = useUserStore((state) => state.refreshQuota);
    const logout = useUserStore((state) => state.logout);
    const theme = useThemeStore((state) => state.theme);
    const canvasTheme = canvasThemes[theme];
    const [pwdOpen, setPwdOpen] = useState(false);
    const [pwdSaving, setPwdSaving] = useState(false);
    const [pwdForm] = Form.useForm<{ currentPassword: string; newPassword: string; confirmPassword: string }>();

    const style: CSSProperties | undefined = variant === "canvas" ? { color: canvasTheme.node.text } : undefined;

    if (!user) {
        const from = `${location.pathname}${location.search}`;
        const loginUrl = from && from !== "/" && !from.startsWith("/login") ? `/login?from=${encodeURIComponent(from)}` : "/login";

        if (variant === "rail") {
            return (
                <button
                    type="button"
                    onClick={() => navigate(loginUrl)}
                    title={t("auth.loginAction")}
                    aria-label={t("auth.loginAction")}
                    className={cn(
                        "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-foreground text-background shadow-xs transition hover:opacity-85 active:scale-[0.96]",
                        className,
                    )}
                >
                    <LogIn className="size-4" />
                </button>
            );
        }

        if (variant === "rail-expanded") {
            return (
                <button
                    type="button"
                    onClick={() => navigate(loginUrl)}
                    className={cn(
                        "inline-flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-foreground px-3 text-xs font-semibold text-background shadow-xs transition hover:opacity-88 active:scale-[0.98]",
                        className,
                    )}
                >
                    <LogIn className="size-3.5" />
                    <span>{t("auth.loginAction")}</span>
                </button>
            );
        }

        return (
            <button
                type="button"
                onClick={() => navigate(loginUrl)}
                className={cn(
                    "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-medium text-background shadow-xs transition hover:opacity-85 active:scale-[0.98]",
                    variant === "canvas" && "backdrop-blur-md",
                    className,
                )}
            >
                <LogIn className="size-3.5" />
                <span>{t("auth.loginAction")}</span>
            </button>
        );
    }

    const handleChangePassword = async () => {
        const values = await pwdForm.validateFields();
        setPwdSaving(true);
        try {
            await serverFetch("/api/auth/change-password", serverJsonInit("POST", { currentPassword: values.currentPassword, newPassword: values.newPassword }));
            message.success("密码修改成功，其他已登录设备已自动下线");
            setPwdOpen(false);
            pwdForm.resetFields();
        } catch (error) {
            if (error instanceof ApiError && error.message === "invalid-current-password") {
                message.error("当前密码不正确");
            } else if (error instanceof ApiError && error.message === "invalid-password") {
                message.error("新密码至少需要 6 位");
            } else {
                message.error("修改密码失败，请稍后重试");
            }
        } finally {
            setPwdSaving(false);
        }
    };

    const quotaRatio = quota && !quota.unlimited && quota.limit > 0 ? Math.min(100, Math.round((quota.used / quota.limit) * 100)) : 0;

    const items: MenuProps["items"] = [
        {
            key: "profile",
            disabled: true,
            label: (
                <div className="flex min-w-44 flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">{user.username}</span>
                        <span className="text-[11px] text-muted-foreground">{user.role === "admin" ? t("auth.roleAdmin") : t("auth.roleUser")}</span>
                    </div>
                    {quota ? (
                        <div className="mt-0.5 rounded-lg bg-muted/60 px-2 py-1.5">
                            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                <span>今日 AI 调用</span>
                                <span className="font-medium text-foreground">
                                    {quota.unlimited ? `${quota.used} 次（不限）` : `${quota.used} / ${quota.limit} 次`}
                                </span>
                            </div>
                            {!quota.unlimited && quota.limit > 0 ? (
                                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-border">
                                    <div
                                        className={cn(
                                            "h-full rounded-full transition-all",
                                            quotaRatio >= 100 ? "bg-red-500" : quotaRatio >= 80 ? "bg-amber-500" : "bg-primary",
                                        )}
                                        style={{ width: `${quotaRatio}%` }}
                                    />
                                </div>
                            ) : null}
                        </div>
                    ) : null}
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
            key: "change-password",
            icon: <KeyRound className="size-4" />,
            label: t("auth.changePassword"),
            onClick: () => {
                pwdForm.resetFields();
                setPwdOpen(true);
            },
        },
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

    const initialChar = (user.username || "U").slice(0, 1).toUpperCase();

    return (
        <>
            <Dropdown
                trigger={["click"]}
                placement={variant === "rail" || variant === "rail-expanded" ? "topRight" : "bottomLeft"}
                menu={{ items }}
                onOpenChange={(open) => {
                    if (open) void refreshQuota();
                }}
            >
                {variant === "rail" ? (
                    <button
                        type="button"
                        className={cn(
                            "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary text-xs font-semibold text-foreground transition hover:border-foreground/30 hover:bg-accent",
                            className,
                        )}
                        title={`${user.username}（${user.role === "admin" ? t("auth.roleAdmin") : t("auth.roleUser")}）`}
                        aria-label={user.username}
                    >
                        {initialChar}
                    </button>
                ) : variant === "rail-expanded" ? (
                    <button
                        type="button"
                        className={cn(
                            "flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-secondary/70 px-2.5 py-2 text-left transition hover:border-foreground/25 hover:bg-accent",
                            className,
                        )}
                        title={user.username}
                    >
                        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-semibold text-background">
                            {initialChar}
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-foreground">{user.username}</span>
                            <span className="block truncate text-[10px] text-muted-foreground">
                                {user.role === "admin" ? t("auth.roleAdmin") : t("auth.roleUser")}
                            </span>
                        </span>
                    </button>
                ) : (
                    <button
                        type="button"
                        style={style}
                        className={cn(
                            "inline-flex h-8 max-w-36 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-secondary/80 px-3 text-xs font-medium text-foreground transition hover:bg-accent",
                            variant === "canvas" && "border-border bg-card/80 text-current backdrop-blur-md hover:bg-accent",
                            className,
                        )}
                        title={user.username}
                    >
                        <User className="size-3.5 shrink-0" />
                        <span className="truncate">{user.username}</span>
                    </button>
                )}
            </Dropdown>

            <Modal
                title={t("auth.changePassword")}
                open={pwdOpen}
                confirmLoading={pwdSaving}
                okText="确认修改"
                cancelText="取消"
                onCancel={() => setPwdOpen(false)}
                onOk={() => void handleChangePassword()}
                destroyOnHidden
            >
                <Form form={pwdForm} layout="vertical" requiredMark={false} className="mt-3">
                    <Form.Item name="currentPassword" label="当前密码" rules={[{ required: true, message: "请输入当前密码" }]}>
                        <Input.Password autoComplete="current-password" placeholder="输入当前正在使用的密码" />
                    </Form.Item>
                    <Form.Item name="newPassword" label="新密码" rules={[{ required: true, min: 6, message: "新密码至少 6 位" }]}>
                        <Input.Password autoComplete="new-password" placeholder="至少 6 位字符" />
                    </Form.Item>
                    <Form.Item
                        name="confirmPassword"
                        label="确认新密码"
                        dependencies={["newPassword"]}
                        rules={[
                            { required: true, message: "请再次输入新密码" },
                            ({ getFieldValue }) => ({
                                validator(_, value) {
                                    if (!value || getFieldValue("newPassword") === value) return Promise.resolve();
                                    return Promise.reject(new Error("两次输入的新密码不一致"));
                                },
                            }),
                        ]}
                    >
                        <Input.Password autoComplete="new-password" placeholder="再次输入新密码" />
                    </Form.Item>
                </Form>
            </Modal>
        </>
    );
}
