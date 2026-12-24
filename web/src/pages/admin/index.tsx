import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { App, Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Statistic, Switch, Table, Tabs, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";

type AdminUser = { id: string; username: string; role: string; disabled: boolean; createdAt: string; projects: number };
type UsageRow = { id: string; username: string; projects: number; logs: number; assets: number; fileBytes: number };
type UsageData = { perUser: UsageRow[]; totals: { projects: number; logs: number; assets: number; fileBytes: number; users: number } };
type AiUsageData = { perUser: Array<{ id: string; username: string; requests: number; requestBytes: number; responseBytes: number; failedRequests: number }>; byHost: Array<{ host: string; requests: number; requestBytes: number; responseBytes: number }> };
type AuditEvent = { actor: string; action: string; target: string; detail: string; createdAt: string };
type BackupInfo = { name: string; size: number; createdAt: string };

function formatBytes(bytes: number) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function AdminUsersTab() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    const [users, setUsers] = useState<AdminUser[]>([]);
    const [loading, setLoading] = useState(false);
    const [createOpen, setCreateOpen] = useState(false);
    const [createForm] = Form.useForm<{ username: string; password: string; role: string }>();
    const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
    const [resetForm] = Form.useForm<{ password: string }>();
    const [deleteConfirm, setDeleteConfirm] = useState("");
    const [inviteCode, setInviteCode] = useState("");
    const [inviteInput, setInviteInput] = useState("");
    const [quotaMb, setQuotaMb] = useState(0);
    const [quotaInput, setQuotaInput] = useState("0");

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const [usersData, inviteData, quotaData] = await Promise.all([
                serverFetch<{ users: AdminUser[] }>("/api/admin/users"),
                serverFetch<{ inviteCode: string }>("/api/admin/invite-code"),
                serverFetch<{ quotaMb: number }>("/api/admin/quota"),
            ]);
            setUsers(usersData.users);
            setInviteCode(inviteData.inviteCode);
            setInviteInput(inviteData.inviteCode);
            setQuotaMb(quotaData.quotaMb);
            setQuotaInput(String(quotaData.quotaMb));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const act = async (fn: () => Promise<unknown>, successText: string) => {
        try {
            await fn();
            message.success(successText);
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "failed");
        }
    };

    const columns: ColumnsType<AdminUser> = [
        { title: t("admin.users.username"), dataIndex: "username", key: "username" },
        {
            title: t("admin.users.role"),
            dataIndex: "role",
            key: "role",
            render: (role: string, record) => (
                <Space>
                    <Tag color={role === "admin" ? "gold" : "default"}>{role === "admin" ? t("admin.users.admin") : t("admin.users.user")}</Tag>
                    <Button
                        size="small"
                        type="text"
                        onClick={() =>
                            modal.confirm({
                                title: role === "admin" ? t("admin.users.demoteConfirm") : t("admin.users.promoteConfirm"),
                                content: record.username,
                                onOk: () => act(() => serverFetch(`/api/admin/users/${record.id}/role`, serverJsonInit("POST", { role: role === "admin" ? "user" : "admin" })), t("admin.users.roleUpdated")),
                            })
                        }
                    >
                        {role === "admin" ? t("admin.users.demote") : t("admin.users.promote")}
                    </Button>
                </Space>
            ),
        },
        { title: t("admin.users.projects"), dataIndex: "projects", key: "projects", width: 90 },
        {
            title: t("admin.users.enabled"),
            dataIndex: "disabled",
            key: "disabled",
            width: 110,
            render: (disabled: boolean, record) => (
                <Switch
                    checked={!disabled}
                    onChange={(checked) =>
                        act(() => serverFetch(`/api/admin/users/${record.id}/${checked ? "enable" : "disable"}`, serverJsonInit("POST", {})), t("admin.users.statusUpdated"))
                    }
                />
            ),
        },
        {
            title: t("admin.users.actions"),
            key: "actions",
            width: 220,
            render: (_, record) => (
                <Space>
                    <Button size="small" onClick={() => { setResetTarget(record); resetForm.resetFields(); }}>
                        {t("admin.users.resetPassword")}
                    </Button>
                    <Popconfirm
                        title={t("admin.users.deleteConfirmTitle")}
                        description={
                            <Space direction="vertical">
                                <Typography.Text type="danger">{t("admin.users.deleteWarning")}</Typography.Text>
                                <Input placeholder={record.username} value={deleteConfirm === record.id ? deleteInputFor(record.id) : ""} onChange={(event) => setDeleteInputFor(record.id, event.target.value)} size="small" />
                            </Space>
                        }
                        onConfirm={() => act(() => serverFetch(`/api/admin/users/${record.id}`, { method: "DELETE", body: JSON.stringify({ confirmUsername: deleteInputFor(record.id) }) }), t("admin.users.deleted"))}
                        disabled={record.role === "admin"}
                    >
                        <Button size="small" danger disabled={record.role === "admin"}>
                            {t("admin.users.delete")}
                        </Button>
                    </Popconfirm>
                </Space>
            ),
        },
    ];

    const deleteInputs = new Map<string, string>();
    function deleteInputFor(id: string) {
        return deleteInputs.get(id) || "";
    }
    function setDeleteInputFor(id: string, value: string) {
        deleteInputs.set(id, value);
        setDeleteConfirm(id);
    }

    return (
        <div className="flex flex-col gap-4">
            <Card size="small" title={t("admin.invite.title")}>
                <Space wrap>
                    <Input
                        className="w-64"
                        value={inviteInput}
                        placeholder={t("admin.invite.placeholder")}
                        onChange={(event) => setInviteInput(event.target.value)}
                    />
                    <Button type="primary" onClick={() => act(() => serverFetch("/api/admin/invite-code", serverJsonInit("PUT", { inviteCode: inviteInput })), t("admin.invite.saved"))}>
                        {t("common.save")}
                    </Button>
                    <Typography.Text type="secondary">{t("admin.invite.hint")}</Typography.Text>
                </Space>
                <div className="mt-3">
                    <Space wrap>
                        <Typography.Text>{t("admin.quota.title")}</Typography.Text>
                        <Input
                            className="w-32"
                            type="number"
                            min={0}
                            value={quotaInput}
                            onChange={(event) => setQuotaInput(event.target.value)}
                            addonAfter="MB"
                        />
                        <Button onClick={() => act(() => serverFetch("/api/admin/quota", serverJsonInit("PUT", { quotaMb: Number(quotaInput) || 0 })), t("admin.quota.saved"))}>
                            {t("common.save")}
                        </Button>
                        <Typography.Text type="secondary">{t("admin.quota.hint", { current: formatBytes(quotaMb * 1024 * 1024) })}</Typography.Text>
                    </Space>
                </div>
            </Card>
            <Card
                size="small"
                title={t("admin.users.title")}
                extra={
                    <Button type="primary" size="small" onClick={() => { setCreateOpen(true); createForm.resetFields(); }}>
                        {t("admin.users.create")}
                    </Button>
                }
            >
                <Table rowKey="id" columns={columns} dataSource={users} loading={loading} pagination={false} size="small" />
            </Card>
            <Modal
                title={t("admin.users.create")}
                open={createOpen}
                onCancel={() => setCreateOpen(false)}
                onOk={() =>
                    createForm.validateFields().then((values) =>
                        act(() => serverFetch("/api/admin/users", serverJsonInit("POST", values)), t("admin.users.created")).then(() => setCreateOpen(false)),
                    )
                }
            >
                <Form form={createForm} layout="vertical" initialValues={{ role: "user" }}>
                    <Form.Item name="username" label={t("auth.username")} rules={[{ required: true }]}>
                        <Input autoComplete="off" />
                    </Form.Item>
                    <Form.Item name="password" label={t("auth.password")} rules={[{ required: true, min: 6 }]}>
                        <Input.Password autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item name="role" label={t("admin.users.role")}>
                        <Select style={{ width: 120 }} options={[{ value: "user", label: t("admin.users.user") }, { value: "admin", label: t("admin.users.admin") }]} />
                    </Form.Item>
                </Form>
            </Modal>
            <Modal
                title={`${t("admin.users.resetPassword")} - ${resetTarget?.username || ""}`}
                open={Boolean(resetTarget)}
                onCancel={() => setResetTarget(null)}
                onOk={() =>
                    resetForm.validateFields().then((values) =>
                        act(() => serverFetch(`/api/admin/users/${resetTarget?.id}/reset-password`, serverJsonInit("POST", values)), t("admin.users.passwordReset")).then(() => setResetTarget(null)),
                    )
                }
            >
                <Form form={resetForm} layout="vertical">
                    <Form.Item name="password" label={t("auth.password")} rules={[{ required: true, min: 6 }]}>
                        <Input.Password autoComplete="new-password" />
                    </Form.Item>
                </Form>
            </Modal>
            <span className="hidden">{inviteCode}</span>
        </div>
    );
}

function AdminUsageTab() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [data, setData] = useState<UsageData | null>(null);
    const [loading, setLoading] = useState(false);
    const [backups, setBackups] = useState<BackupInfo[]>([]);
    const [backingUp, setBackingUp] = useState(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const [usage, backupData] = await Promise.all([
                serverFetch<UsageData>("/api/admin/usage"),
                serverFetch<{ backups: BackupInfo[] }>("/api/admin/backups"),
            ]);
            setData(usage);
            setBackups(backupData.backups);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const triggerBackup = async () => {
        setBackingUp(true);
        try {
            const result = await serverFetch<{ backups: BackupInfo[] }>("/api/admin/backups", serverJsonInit("POST", {}));
            setBackups(result.backups);
            message.success(t("admin.backup.created"));
        } catch {
            message.error(t("admin.backup.failed"));
        } finally {
            setBackingUp(false);
        }
    };

    const columns: ColumnsType<UsageRow> = [
        { title: t("admin.users.username"), dataIndex: "username", key: "username" },
        { title: t("admin.usage.projects"), dataIndex: "projects", key: "projects" },
        { title: t("admin.usage.logs"), dataIndex: "logs", key: "logs" },
        { title: t("admin.usage.assets"), dataIndex: "assets", key: "assets" },
        { title: t("admin.usage.fileSize"), dataIndex: "fileBytes", key: "fileBytes", render: (value: number) => formatBytes(value) },
    ];

    return (
        <div className="flex flex-col gap-4">
            <Card size="small" loading={loading || !data}>
                {data && (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                        <Statistic title={t("admin.usage.users")} value={data.totals.users} />
                        <Statistic title={t("admin.usage.projects")} value={data.totals.projects} />
                        <Statistic title={t("admin.usage.logs")} value={data.totals.logs} />
                        <Statistic title={t("admin.usage.assets")} value={data.totals.assets} />
                        <Statistic title={t("admin.usage.fileSize")} value={formatBytes(data.totals.fileBytes)} />
                    </div>
                )}
            </Card>
            <Card size="small" title={t("admin.usage.perUser")}>
                <Table rowKey="id" columns={columns} dataSource={data?.perUser || []} loading={loading} pagination={false} size="small" />
            </Card>
            <Card
                size="small"
                title={t("admin.backup.title")}
                extra={
                    <Button size="small" type="primary" loading={backingUp} onClick={() => void triggerBackup()}>
                        {t("admin.backup.now")}
                    </Button>
                }
            >
                <Table
                    rowKey="name"
                    size="small"
                    pagination={false}
                    dataSource={backups}
                    columns={[
                        { title: t("admin.backup.file"), dataIndex: "name", key: "name" },
                        { title: t("admin.backup.size"), dataIndex: "size", key: "size", width: 120, render: (value: number) => formatBytes(value) },
                        { title: t("admin.backup.time"), dataIndex: "createdAt", key: "createdAt", width: 200, render: (value: string) => new Date(value).toLocaleString() },
                    ]}
                />
                <Typography.Text type="secondary" className="mt-2 block text-xs">{t("admin.backup.hint")}</Typography.Text>
            </Card>
        </div>
    );
}

function AdminAiUsageTab() {
    const { t } = useTranslation();
    const [data, setData] = useState<AiUsageData | null>(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        void (async () => {
            setLoading(true);
            try {
                setData(await serverFetch<AiUsageData>("/api/admin/ai-usage"));
            } finally {
                setLoading(false);
            }
        })();
    }, []);

    const perUserColumns: ColumnsType<AiUsageData["perUser"][number]> = [
        { title: t("admin.users.username"), dataIndex: "username", key: "username" },
        { title: t("admin.ai.requests"), dataIndex: "requests", key: "requests" },
        { title: t("admin.ai.failed"), dataIndex: "failedRequests", key: "failedRequests" },
        { title: t("admin.ai.sent"), dataIndex: "requestBytes", key: "requestBytes", render: (value: number) => formatBytes(value) },
        { title: t("admin.ai.received"), dataIndex: "responseBytes", key: "responseBytes", render: (value: number) => formatBytes(value) },
    ];
    const byHostColumns: ColumnsType<AiUsageData["byHost"][number]> = [
        { title: t("admin.ai.host"), dataIndex: "host", key: "host" },
        { title: t("admin.ai.requests"), dataIndex: "requests", key: "requests" },
        { title: t("admin.ai.sent"), dataIndex: "requestBytes", key: "requestBytes", render: (value: number) => formatBytes(value) },
        { title: t("admin.ai.received"), dataIndex: "responseBytes", key: "responseBytes", render: (value: number) => formatBytes(value) },
    ];

    return (
        <div className="flex flex-col gap-4">
            <Card size="small" title={t("admin.ai.perUser")}>
                <Table rowKey="id" columns={perUserColumns} dataSource={data?.perUser || []} loading={loading} pagination={false} size="small" />
            </Card>
            <Card size="small" title={t("admin.ai.byHost")}>
                <Table rowKey="host" columns={byHostColumns} dataSource={data?.byHost || []} loading={loading} pagination={false} size="small" />
            </Card>
        </div>
    );
}

function AdminAuditTab() {
    const { t } = useTranslation();
    const [events, setEvents] = useState<AuditEvent[]>([]);
    const [loading, setLoading] = useState(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const data = await serverFetch<{ events: AuditEvent[] }>("/api/admin/audit-log?limit=200");
            setEvents(data.events);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const columns: ColumnsType<AuditEvent> = [
        { title: t("admin.audit.time"), dataIndex: "createdAt", key: "createdAt", width: 180, render: (value: string) => new Date(value).toLocaleString() },
        { title: t("admin.audit.actor"), dataIndex: "actor", key: "actor", width: 140 },
        { title: t("admin.audit.action"), dataIndex: "action", key: "action", width: 200, render: (value: string) => <Tag>{value}</Tag> },
        { title: t("admin.audit.target"), dataIndex: "target", key: "target", width: 160 },
        { title: t("admin.audit.detail"), dataIndex: "detail", key: "detail" },
    ];

    return (
        <Card size="small" title={t("admin.audit.title")} extra={<Button size="small" onClick={() => void refresh()}>{t("admin.audit.refresh")}</Button>}>
            <Table rowKey={(record) => `${record.createdAt}-${record.actor}-${record.action}-${record.target}`} columns={columns} dataSource={events} loading={loading} pagination={{ pageSize: 20 }} size="small" />
        </Card>
    );
}

export default function AdminPage() {
    const { t } = useTranslation();
    const items = [
        { key: "users", label: t("admin.users.title"), children: <AdminUsersTab /> },
        { key: "usage", label: t("admin.usage.title"), children: <AdminUsageTab /> },
        { key: "ai-usage", label: t("admin.ai.title"), children: <AdminAiUsageTab /> },
        { key: "audit", label: t("admin.audit.title"), children: <AdminAuditTab /> },
    ];
    return (
        <main className="thin-scrollbar h-full overflow-y-auto bg-background text-foreground">
            <div className="mx-auto max-w-6xl px-6 py-8">
                <div className="mb-6 border-b border-border pb-5">
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t("admin.title")}</h1>
                    <p className="mt-1.5 text-sm text-muted-foreground">{t("admin.description")}</p>
                </div>
                <Tabs items={items} />
            </div>
        </main>
    );
}
