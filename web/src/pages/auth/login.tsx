import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Form, Input, message } from "antd";

import { ApiError } from "@/services/api/server-client";
import { useUserStore } from "@/stores/use-user-store";

const ERROR_KEYS: Record<string, string> = {
    "invalid-credentials": "auth.error.invalidCredentials",
    "account-disabled": "auth.error.accountDisabled",
    "account-expired": "auth.error.accountExpired",
    "invalid-username": "auth.error.invalidUsername",
    "invalid-password": "auth.error.invalidPassword",
    "username-taken": "auth.error.usernameTaken",
    "invalid-invite-code": "auth.error.invalidInviteCode",
    "registration-closed": "auth.error.registrationClosed",
    "already-initialized": "auth.error.alreadyInitialized",
    "too-many-attempts": "auth.error.tooManyAttempts",
};

function errorText(error: unknown) {
    const key = error instanceof ApiError ? ERROR_KEYS[error.message] : undefined;
    return key || "auth.error.generic";
}

export default function LoginPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const { login, register, setupAdmin, checkAuth, fetchServerStatus, serverStatus } = useUserStore();
    const [form] = Form.useForm();
    const [mode, setMode] = useState<"login" | "register" | "setup">("login");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const from = new URLSearchParams(location.search).get("from") || (location.state as { from?: string } | null)?.from || "/";

    useEffect(() => {
        void (async () => {
            const user = await checkAuth();
            if (user) navigate(from, { replace: true });
        })();
        void fetchServerStatus()
            .then((status) => {
                if (status.needsSetup) setMode("setup");
            })
            .catch(() => setError("auth.error.serverUnreachable"));
    }, []);

    const submit = async (values: { username: string; password: string; inviteCode?: string }) => {
        setLoading(true);
        setError(null);
        try {
            if (mode === "setup") {
                await setupAdmin(values.username, values.password);
                await useUserStore.getState().login(values.username, values.password);
            } else if (mode === "register") {
                await register(values.username, values.password, values.inviteCode || "");
                await login(values.username, values.password);
            } else {
                await login(values.username, values.password);
            }
            message.success(t("auth.loginSuccess"));
            navigate(from, { replace: true });
        } catch (err) {
            setError(errorText(err));
        } finally {
            setLoading(false);
        }
    };

    return (
        <main className="relative flex h-full items-center justify-center overflow-hidden bg-background px-4">
            <div className="pointer-events-none absolute -top-32 left-1/2 h-96 w-[38rem] -translate-x-1/2 rounded-full bg-primary/10 blur-3xl dark:bg-primary/15" />

            <div className="relative w-full max-w-[400px] rounded-3xl border border-border bg-card p-8 shadow-xl">
                <div className="mb-7 flex flex-col items-center text-center">
                    <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-[#1d1d1f] shadow-md dark:border dark:border-white/15 dark:bg-[#23262f]">
                        <div
                            className="size-7 bg-white"
                            style={{ mask: "url(/logo.svg) center / contain no-repeat", WebkitMask: "url(/logo.svg) center / contain no-repeat" }}
                        />
                    </div>
                    <h1 className="text-xl font-semibold tracking-tight text-foreground">{t("auth.title")}</h1>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{t("auth.description")}</p>
                </div>

                {error && <Alert type="error" showIcon className="mb-4 rounded-xl" message={t(error)} />}

                <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}>
                    <Form.Item name="username" label={t("auth.username")} rules={[{ required: true, message: t("auth.error.usernameRequired") }]}>
                        <Input size="large" autoComplete="username" />
                    </Form.Item>
                    <Form.Item name="password" label={t("auth.password")} rules={[{ required: true, message: t("auth.error.passwordRequired") }]}>
                        <Input.Password size="large" autoComplete={mode === "login" ? "current-password" : "new-password"} />
                    </Form.Item>
                    {mode === "register" && (
                        <Form.Item name="inviteCode" label={t("auth.inviteCode")} rules={[{ required: true, message: t("auth.error.inviteCodeRequired") }]}>
                            <Input size="large" />
                        </Form.Item>
                    )}
                    <Button
                        type="primary"
                        size="large"
                        htmlType="submit"
                        block
                        loading={loading}
                        className="mt-1 !h-11 !rounded-xl !border-0 !bg-[#1d1d1f] !text-white hover:!bg-black dark:!bg-[#f5f5f7] dark:!text-[#1d1d1f] dark:hover:!bg-white"
                    >
                        {mode === "setup" ? t("auth.setupAction") : mode === "register" ? t("auth.registerAction") : t("auth.loginAction")}
                    </Button>
                </Form>

                {serverStatus?.registrationOpen && mode !== "setup" && (
                    <div className="mt-4 text-center text-sm">
                        {mode === "register" ? (
                            <Button type="link" size="small" onClick={() => { setMode("login"); setError(null); }}>
                                {t("auth.switchToLogin")}
                            </Button>
                        ) : (
                            <Button type="link" size="small" onClick={() => { setMode("register"); setError(null); }}>
                                {t("auth.switchToRegister")}
                            </Button>
                        )}
                    </div>
                )}

                {from.startsWith("/admin") && <p className="mt-3 text-center text-xs text-muted-foreground">{t("auth.loginRequiredHint")}</p>}

                <div className="mt-5 border-t border-border/70 pt-4 text-center">
                    <Button type="link" size="small" className="!text-muted-foreground hover:!text-foreground" onClick={() => navigate("/", { replace: true })}>
                        {t("auth.backToHome")}
                    </Button>
                </div>
            </div>
        </main>
    );
}