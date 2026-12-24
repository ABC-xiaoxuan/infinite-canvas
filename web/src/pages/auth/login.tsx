import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Form, Input, message } from "antd";

import { ApiError } from "@/services/api/server-client";
import { useUserStore } from "@/stores/use-user-store";

const ERROR_KEYS: Record<string, string> = {
    "invalid-credentials": "auth.error.invalidCredentials",
    "account-disabled": "auth.error.accountDisabled",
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
        <main className="flex h-full items-center justify-center bg-background px-4">
            <div className="w-full max-w-sm">
                <div className="mb-8 flex flex-col items-center gap-3">
                    <div className="h-12 w-12 bg-stone-900 dark:bg-stone-100" style={{ mask: "url(/logo.svg) center / contain no-repeat", WebkitMask: "url(/logo.svg) center / contain no-repeat" }} />
                    <h1 className="text-lg font-semibold text-stone-950 dark:text-stone-100">{t("auth.title")}</h1>
                    <p className="text-sm text-stone-500">{t("auth.description")}</p>
                </div>
                {error && (
                    <Alert type="error" showIcon className="mb-4" message={t(error)} />
                )}
                <Form form={form} layout="vertical" onFinish={submit} requiredMark={false}>
                    <Form.Item name="username" label={t("auth.username")} rules={[{ required: true, message: t("auth.error.usernameRequired") }]}>
                        <Input autoComplete="username" />
                    </Form.Item>
                    <Form.Item name="password" label={t("auth.password")} rules={[{ required: true, message: t("auth.error.passwordRequired") }]}>
                        <Input.Password autoComplete={mode === "login" ? "current-password" : "new-password"} />
                    </Form.Item>
                    {mode === "register" && (
                        <Form.Item name="inviteCode" label={t("auth.inviteCode")} rules={[{ required: true, message: t("auth.error.inviteCodeRequired") }]}>
                            <Input />
                        </Form.Item>
                    )}
                    <Button type="primary" htmlType="submit" block loading={loading}>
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
                {from.startsWith("/admin") && <p className="mt-2 text-center text-xs text-stone-400">{t("auth.loginRequiredHint")}</p>}
                <div className="mt-4 text-center">
                    <Button type="link" size="small" onClick={() => navigate("/", { replace: true })}>
                        {t("auth.backToHome")}
                    </Button>
                </div>
            </div>
        </main>
    );
}