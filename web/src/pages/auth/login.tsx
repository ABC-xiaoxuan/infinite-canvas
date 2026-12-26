import { useEffect, useState } from "react";
import { CheckCircle2, Ticket } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Form, Input, Segmented, message } from "antd";

import { ApiError } from "@/services/api/server-client";
import { useUserStore } from "@/stores/use-user-store";

const ERROR_TEXT_MAP: Record<string, string> = {
    "invalid-credentials": "用户名或密码错误",
    "account-disabled": "该账号已被停用，请联系管理员",
    "account-expired": "该账号已过有效期，请联系管理员续期",
    "account-pending": "你的注册申请正在等待管理员审核，通过后即可登录",
    "account-rejected": "该账号的注册申请未通过审核，如有疑问请联系管理员",
    "invalid-username": "用户名需为 2~32 位字母、数字、下划线或短横线",
    "invalid-password": "密码长度至少需要 6 位",
    "username-taken": "该用户名已被注册，请换一个试试",
    "invalid-invite-code": "邀请码无效，请核对后重试",
    "invite-code-expired": "该邀请码已过期",
    "invite-code-exhausted": "该邀请码使用次数已用完",
    "invite-code-disabled": "该邀请码已被管理员停用",
    "registration-closed": "当前未开放自主注册，请联系管理员分配账号",
    "already-initialized": "管理员已初始化，请直接登录",
    "too-many-attempts": "登录尝试过于频繁，请 1 分钟后再试",
    "too-many-registrations": "当前网络注册过于频繁，请稍后再试",
};

function resolveErrorMessage(error: unknown, fallback: string) {
    if (error instanceof ApiError && ERROR_TEXT_MAP[error.message]) {
        return ERROR_TEXT_MAP[error.message];
    }
    return fallback;
}

export default function LoginPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const { login, register, setupAdmin, checkAuth, fetchServerStatus, serverStatus } = useUserStore();
    const [form] = Form.useForm();

    const search = new URLSearchParams(location.search);
    const urlInvite = (search.get("invite") || "").trim();
    const urlWantsRegister = search.get("mode") === "register" || Boolean(urlInvite);
    const from = search.get("from") || (location.state as { from?: string } | null)?.from || "/";

    const [mode, setMode] = useState<"login" | "register" | "setup">(urlWantsRegister ? "register" : "login");
    const [showOptionalInvite, setShowOptionalInvite] = useState(Boolean(urlInvite));
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [pendingSubmitted, setPendingSubmitted] = useState<string | null>(null);

    useEffect(() => {
        if (urlInvite) {
            form.setFieldValue("inviteCode", urlInvite);
        }
        void (async () => {
            const user = await checkAuth();
            if (user) navigate(from, { replace: true });
        })();
        void fetchServerStatus()
            .then((status) => {
                if (status.needsSetup) {
                    setMode("setup");
                } else if (!status.registrationOpen && mode === "register") {
                    setMode("login");
                }
            })
            .catch(() => setError(t("auth.error.serverUnreachable")));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const regMode = serverStatus?.registrationMode || (serverStatus?.registrationOpen ? "invite" : "closed");
    const canRegister = Boolean(serverStatus?.registrationOpen) && mode !== "setup";
    const inviteRequired = mode === "register" && regMode === "invite";

    const submit = async (values: { username: string; password: string; confirmPassword?: string; inviteCode?: string }) => {
        setLoading(true);
        setError(null);
        try {
            if (mode === "setup") {
                await setupAdmin(values.username, values.password);
                await useUserStore.getState().login(values.username, values.password);
                message.success("管理员初始化完成并已自动登录");
                navigate(from, { replace: true });
                return;
            }
            if (mode === "register") {
                const res = await register(values.username, values.password, values.inviteCode || "");
                if (res.status === "pending") {
                    setPendingSubmitted(values.username.trim());
                    return;
                }
                await login(values.username, values.password);
                message.success("注册成功，欢迎开始创作！");
                navigate(from, { replace: true });
                return;
            }
            await login(values.username, values.password);
            message.success(t("auth.loginSuccess"));
            navigate(from, { replace: true });
        } catch (err) {
            setError(resolveErrorMessage(err, t("auth.error.generic")));
        } finally {
            setLoading(false);
        }
    };

    return (
        <main className="relative flex min-h-dvh items-center justify-center overflow-y-auto bg-background px-4 py-8">
            <div className="pointer-events-none absolute -top-32 left-1/2 h-96 w-[38rem] -translate-x-1/2 rounded-full bg-foreground/[0.04] blur-3xl dark:bg-white/[0.05]" />

            <div className="relative w-full max-w-[420px] rounded-3xl border border-border bg-card p-8 shadow-xl">
                <div className="mb-6 flex flex-col items-center text-center">
                    <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-foreground text-background shadow-md">
                        <div
                            className="size-7 bg-current"
                            style={{ mask: "url(/logo.svg) center / contain no-repeat", WebkitMask: "url(/logo.svg) center / contain no-repeat" }}
                        />
                    </div>
                    <h1 className="text-xl font-semibold tracking-tight text-foreground">
                        {mode === "setup" ? "初始化管理员账号" : mode === "register" ? "注册无限画布账号" : "登录无限画布"}
                    </h1>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                        {mode === "register"
                            ? "创建个人账号，自动云端保存你的画布项目、资产收藏与创作历史。"
                            : t("auth.description")}
                    </p>
                </div>

                {pendingSubmitted ? (
                    <div className="space-y-5 py-2 text-center">
                        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-secondary text-foreground">
                            <CheckCircle2 className="size-6" />
                        </div>
                        <div className="space-y-1.5">
                            <h2 className="text-base font-semibold text-foreground">注册申请已提交</h2>
                            <p className="text-xs leading-6 text-muted-foreground">
                                账号 <strong className="text-foreground">{pendingSubmitted}</strong> 已进入管理员审核队列，审核通过后即可直接登录使用。
                            </p>
                        </div>
                        <div className="flex flex-col gap-2 pt-2">
                            <Button
                                type="primary"
                                size="large"
                                block
                                className="!h-10 !rounded-xl !border-0"
                                onClick={() => {
                                    setPendingSubmitted(null);
                                    setMode("login");
                                    form.setFieldsValue({ username: pendingSubmitted, password: "" });
                                }}
                            >
                                返回登录页
                            </Button>
                            <Button block size="large" className="!h-10 !rounded-xl" onClick={() => navigate("/", { replace: true })}>
                                先回首页逛逛
                            </Button>
                        </div>
                    </div>
                ) : (
                    <>
                        {canRegister ? (
                            <div className="mb-5">
                                <Segmented
                                    block
                                    size="large"
                                    value={mode}
                                    onChange={(val) => {
                                        setMode(val as "login" | "register");
                                        setError(null);
                                    }}
                                    options={[
                                        { value: "login", label: "账号登录" },
                                        { value: "register", label: regMode === "open" ? "免费注册" : "邀请码注册" },
                                    ]}
                                />
                            </div>
                        ) : null}

                        {mode === "register" && serverStatus?.welcomeNotice ? (
                            <Alert type="info" showIcon className="mb-4 rounded-xl text-xs" message={serverStatus.welcomeNotice} />
                        ) : null}

                        {mode === "register" && serverStatus?.requireApproval ? (
                            <div className="mb-4 rounded-xl border border-border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
                                当前站点开启了人工审核：提交注册后需管理员通过方可登录。
                            </div>
                        ) : null}

                        {error ? <Alert type="error" showIcon className="mb-4 rounded-xl" message={error} /> : null}

                        <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}>
                            <Form.Item
                                name="username"
                                label={t("auth.username")}
                                extra={mode !== "login" ? <span className="text-[11px] text-muted-foreground">2~32 位字母、数字、下划线或短横线</span> : undefined}
                                rules={[
                                    { required: true, message: t("auth.error.usernameRequired") },
                                    ...(mode !== "login"
                                        ? [{ pattern: /^[a-zA-Z0-9_-]{2,32}$/, message: "需为 2~32 位字母、数字、下划线或短横线" }]
                                        : []),
                                ]}
                            >
                                <Input size="large" placeholder={mode === "login" ? "输入用户名" : "如：designer_01"} autoComplete="username" />
                            </Form.Item>

                            <Form.Item
                                name="password"
                                label={t("auth.password")}
                                rules={[
                                    { required: true, message: t("auth.error.passwordRequired") },
                                    ...(mode !== "login" ? [{ min: 6, message: "密码至少需要 6 位" }] : []),
                                ]}
                            >
                                <Input.Password
                                    size="large"
                                    placeholder={mode === "login" ? "输入密码" : "设置至少 6 位登录密码"}
                                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                                />
                            </Form.Item>

                            {mode !== "login" ? (
                                <Form.Item
                                    name="confirmPassword"
                                    label="确认密码"
                                    dependencies={["password"]}
                                    rules={[
                                        { required: true, message: "请再次输入密码确认" },
                                        ({ getFieldValue }) => ({
                                            validator(_, value) {
                                                if (!value || getFieldValue("password") === value) return Promise.resolve();
                                                return Promise.reject(new Error("两次输入的密码不一致"));
                                            },
                                        }),
                                    ]}
                                >
                                    <Input.Password size="large" placeholder="再次输入密码" autoComplete="new-password" />
                                </Form.Item>
                            ) : null}

                            {inviteRequired ? (
                                <Form.Item
                                    name="inviteCode"
                                    label={t("auth.inviteCode")}
                                    rules={[{ required: true, message: t("auth.error.inviteCodeRequired") }]}
                                >
                                    <Input size="large" placeholder="输入管理员发放的邀请码" />
                                </Form.Item>
                            ) : mode === "register" && regMode === "open" ? (
                                showOptionalInvite ? (
                                    <Form.Item name="inviteCode" label="邀请码（选填，如有专属额度码可填写）">
                                        <Input size="large" placeholder="无邀请码留空即可直接注册" />
                                    </Form.Item>
                                ) : (
                                    <div className="mb-4">
                                        <button
                                            type="button"
                                            onClick={() => setShowOptionalInvite(true)}
                                            className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground transition hover:text-foreground"
                                        >
                                            <Ticket className="size-3.5" />
                                            <span>我有邀请码（选填）</span>
                                        </button>
                                    </div>
                                )
                            ) : null}

                            <Button
                                type="primary"
                                size="large"
                                htmlType="submit"
                                block
                                loading={loading}
                                className="mt-1 !h-11 !rounded-xl !border-0"
                            >
                                {mode === "setup"
                                    ? t("auth.setupAction")
                                    : mode === "register"
                                      ? serverStatus?.requireApproval
                                          ? "提交注册申请"
                                          : "立即注册并登录"
                                      : t("auth.loginAction")}
                            </Button>
                        </Form>

                        {from.startsWith("/admin") ? (
                            <p className="mt-3 text-center text-xs text-muted-foreground">{t("auth.loginRequiredHint")}</p>
                        ) : null}

                        <div className="mt-5 border-t border-border/70 pt-4 text-center">
                            <Button
                                type="link"
                                size="small"
                                className="!text-muted-foreground hover:!text-foreground"
                                onClick={() => navigate("/", { replace: true })}
                            >
                                {t("auth.backToHome")}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </main>
    );
}
