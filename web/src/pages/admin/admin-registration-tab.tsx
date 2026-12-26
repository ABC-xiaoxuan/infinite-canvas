import { useCallback, useEffect, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import {
    App,
    Button,
    Card,
    DatePicker,
    Form,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    Segmented,
    Select,
    Space,
    Switch,
    Table,
    Tag,
    Tooltip,
    Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { Copy, Link2, Megaphone, Plus, RefreshCw, Save, Ticket, Trash2 } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { serverFetch, serverJsonInit } from "@/services/api/server-client";
import { useUserStore } from "@/stores/use-user-store";

type RegistrationMode = "closed" | "invite" | "open";

type RegistrationSettings = {
    mode: RegistrationMode;
    requireApproval: boolean;
    defaultTrialDays: number;
    defaultDailyAiLimit: number | null;
    maxPerIpPerHour: number;
    welcomeNotice: string;
};

type SiteAnnouncement = {
    enabled: boolean;
    text: string;
    tone: "info" | "warning";
};

type InviteCodeItem = {
    code: string;
    note: string;
    maxUses: number;
    usedCount: number;
    expiresAt: string | null;
    expired: boolean;
    exhausted: boolean;
    trialDays: number;
    dailyAiLimit: number | null;
    disabled: boolean;
    createdBy: string;
    createdAt: string;
};

export function AdminRegistrationTab() {
    const { message } = App.useApp();
    const copyText = useCopyText();
    const fetchServerStatus = useUserStore((state) => state.fetchServerStatus);

    const [loading, setLoading] = useState(false);
    const [savingReg, setSavingReg] = useState(false);
    const [savingLegacy, setSavingLegacy] = useState(false);
    const [savingAnn, setSavingAnn] = useState(false);

    const [reg, setReg] = useState<RegistrationSettings>({
        mode: "open",
        requireApproval: false,
        defaultTrialDays: 0,
        defaultDailyAiLimit: 10,
        maxPerIpPerHour: 5,
        welcomeNotice: "",
    });
    const [legacyCode, setLegacyCode] = useState("");
    const [announcement, setAnnouncement] = useState<SiteAnnouncement>({
        enabled: false,
        text: "",
        tone: "info",
    });
    const [codes, setCodes] = useState<InviteCodeItem[]>([]);

    // 生成邀请码弹窗
    const [createOpen, setCreateOpen] = useState(false);
    const [createMode, setCreateMode] = useState<"batch" | "custom">("batch");
    const [creating, setCreating] = useState(false);
    const [createForm] = Form.useForm<{
        count?: number;
        prefix?: string;
        customCode?: string;
        note?: string;
        maxUses?: number;
        expiresAt?: Dayjs | null;
        trialDays?: number;
        dailyAiLimit?: number | null;
    }>();
    const [issuedCodes, setIssuedCodes] = useState<InviteCodeItem[] | null>(null);

    const loadAll = useCallback(async () => {
        setLoading(true);
        try {
            const [regData, annData, codesData] = await Promise.all([
                serverFetch<{ settings: RegistrationSettings; legacyInviteCode: string }>("/api/admin/registration-settings"),
                serverFetch<{ announcement: SiteAnnouncement }>("/api/admin/announcement"),
                serverFetch<{ codes: InviteCodeItem[] }>("/api/admin/invite-codes"),
            ]);
            setReg(regData.settings);
            setLegacyCode(regData.legacyInviteCode || "");
            setAnnouncement(annData.announcement);
            setCodes(codesData.codes);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载注册与运营设置失败");
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const saveRegSettings = async () => {
        setSavingReg(true);
        try {
            const res = await serverFetch<{ settings: RegistrationSettings }>(
                "/api/admin/registration-settings",
                serverJsonInit("PUT", reg),
            );
            setReg(res.settings);
            void fetchServerStatus().catch(() => undefined);
            message.success("注册策略已保存并实时生效");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存注册策略失败");
        } finally {
            setSavingReg(false);
        }
    };

    const saveLegacyInvite = async () => {
        setSavingLegacy(true);
        try {
            await serverFetch("/api/admin/invite-code", serverJsonInit("PUT", { inviteCode: legacyCode.trim() }));
            message.success(legacyCode.trim() ? "通用固定邀请码已更新" : "已清空通用固定邀请码");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSavingLegacy(false);
        }
    };

    const saveAnnouncementSettings = async () => {
        setSavingAnn(true);
        try {
            const res = await serverFetch<{ announcement: SiteAnnouncement }>(
                "/api/admin/announcement",
                serverJsonInit("PUT", announcement),
            );
            setAnnouncement(res.announcement);
            void fetchServerStatus().catch(() => undefined);
            message.success("全站公告已更新并生效");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存公告失败");
        } finally {
            setSavingAnn(false);
        }
    };

    const handleCreateCodes = async () => {
        const values = await createForm.validateFields();
        setCreating(true);
        try {
            const payload =
                createMode === "custom"
                    ? {
                          customCode: values.customCode?.trim(),
                          note: values.note || "",
                          maxUses: values.maxUses ?? 1,
                          expiresAt: values.expiresAt ? values.expiresAt.toISOString() : null,
                          trialDays: values.trialDays ?? 0,
                          dailyAiLimit: values.dailyAiLimit ?? null,
                      }
                    : {
                          count: values.count ?? 5,
                          prefix: values.prefix || "",
                          note: values.note || "",
                          maxUses: values.maxUses ?? 1,
                          expiresAt: values.expiresAt ? values.expiresAt.toISOString() : null,
                          trialDays: values.trialDays ?? 0,
                          dailyAiLimit: values.dailyAiLimit ?? null,
                      };
            const res = await serverFetch<{ codes: InviteCodeItem[] }>("/api/admin/invite-codes", serverJsonInit("POST", payload));
            message.success(`成功生成 ${res.codes.length} 个邀请码`);
            setCreateOpen(false);
            createForm.resetFields();
            setIssuedCodes(res.codes);
            await loadAll();
        } catch (error) {
            const msg = error instanceof Error ? error.message : "生成邀请码失败";
            if (msg === "code-already-exists") message.error("该自定义邀请码已存在，请换一个");
            else if (msg === "invalid-code-format") message.error("邀请码仅支持 3~32 位大写字母、数字、下划线或短横线");
            else message.error(msg);
        } finally {
            setCreating(false);
        }
    };

    const toggleCodeDisabled = async (item: InviteCodeItem, disabled: boolean) => {
        try {
            await serverFetch(`/api/admin/invite-codes/${encodeURIComponent(item.code)}`, serverJsonInit("PATCH", { disabled }));
            message.success(disabled ? "已停用该邀请码" : "已重新启用该邀请码");
            await loadAll();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "操作失败");
        }
    };

    const deleteCode = async (code: string) => {
        try {
            await serverFetch(`/api/admin/invite-codes/${encodeURIComponent(code)}`, { method: "DELETE" });
            message.success("已删除邀请码");
            await loadAll();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "删除失败");
        }
    };

    const inviteRegisterUrl = (code: string) => `${window.location.origin}/login?mode=register&invite=${encodeURIComponent(code)}`;

    const columns: ColumnsType<InviteCodeItem> = [
        {
            title: "邀请码",
            dataIndex: "code",
            key: "code",
            width: 180,
            render: (code: string) => (
                <button
                    type="button"
                    onClick={() => copyText(code, `已复制邀请码 ${code}`)}
                    className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-xs font-semibold text-foreground hover:opacity-75"
                    title="点击复制邀请码"
                >
                    <span>{code}</span>
                    <Copy className="size-3 text-muted-foreground" />
                </button>
            ),
        },
        {
            title: "状态",
            key: "status",
            width: 96,
            render: (_, row) => {
                if (row.disabled) return <Tag color="red">已停用</Tag>;
                if (row.expired) return <Tag color="orange">已过期</Tag>;
                if (row.exhausted) return <Tag>已用完</Tag>;
                return <Tag color="green">可用</Tag>;
            },
        },
        {
            title: "使用进度",
            key: "uses",
            width: 110,
            render: (_, row) => (
                <span className="font-mono text-xs">
                    {row.usedCount} / {row.maxUses === 0 ? "不限" : row.maxUses}
                </span>
            ),
        },
        {
            title: "专属权益",
            key: "perks",
            width: 180,
            render: (_, row) => (
                <Space size={4} wrap>
                    {row.trialDays > 0 ? <Tag className="m-0">{row.trialDays} 天试用</Tag> : <Tag className="m-0">默认有效期</Tag>}
                    {row.dailyAiLimit !== null ? (
                        <Tag color="blue" className="m-0">
                            {row.dailyAiLimit === 0 ? "不限日额" : `${row.dailyAiLimit} 次/天`}
                        </Tag>
                    ) : null}
                </Space>
            ),
        },
        {
            title: "备注",
            dataIndex: "note",
            key: "note",
            ellipsis: true,
            render: (v: string) => v || <span className="text-muted-foreground">—</span>,
        },
        {
            title: "过期时间",
            dataIndex: "expiresAt",
            key: "expiresAt",
            width: 148,
            render: (v: string | null) => (v ? dayjs(v).format("YYYY-MM-DD HH:mm") : "永久有效"),
        },
        {
            title: "启用",
            key: "toggle",
            width: 72,
            render: (_, row) => <Switch size="small" checked={!row.disabled} onChange={(checked) => void toggleCodeDisabled(row, !checked)} />,
        },
        {
            title: "操作",
            key: "actions",
            width: 120,
            render: (_, row) => (
                <Space size={4}>
                    <Tooltip title="复制免填码注册推广链接">
                        <Button
                            size="small"
                            type="text"
                            icon={<Link2 className="size-3.5" />}
                            onClick={() => copyText(inviteRegisterUrl(row.code), "已复制邀请注册链接")}
                        />
                    </Tooltip>
                    <Popconfirm title={`确认删除邀请码 ${row.code}？`} okText="删除" cancelText="取消" onConfirm={() => void deleteCode(row.code)}>
                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} />
                    </Popconfirm>
                </Space>
            ),
        },
    ];

    return (
        <div className="space-y-4">
            {/* 1. 注册模式与新用户默认策略 */}
            <Card
                size="small"
                loading={loading}
                title="C 端自助注册策略与新手默认额度"
                extra={
                    <Button type="primary" icon={<Save className="size-3.5" />} loading={savingReg} onClick={() => void saveRegSettings()}>
                        保存注册策略
                    </Button>
                }
            >
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <div className="text-sm font-medium text-foreground">注册开放模式</div>
                            <div className="text-xs text-muted-foreground">
                                控制登录页是否向访客开放自主注册入口（切换后立即生效，无需重启服务）
                            </div>
                        </div>
                        <Segmented
                            value={reg.mode}
                            onChange={(val) => setReg((prev) => ({ ...prev, mode: val as RegistrationMode }))}
                            options={[
                                { value: "closed", label: "关闭注册（仅后台发号）" },
                                { value: "invite", label: "仅限邀请码注册" },
                                { value: "open", label: "开放自由注册（推荐 C 端）" },
                            ]}
                        />
                    </div>

                    <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">新注册是否需要人工审核</span>
                            <div className="flex h-8 items-center gap-2">
                                <Switch
                                    checked={reg.requireApproval}
                                    onChange={(checked) => setReg((prev) => ({ ...prev, requireApproval: checked }))}
                                />
                                <span className="text-xs text-muted-foreground">
                                    {reg.requireApproval ? "开启：提交后需后台通过" : "关闭：注册即自动登录"}
                                </span>
                            </div>
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">新用户默认试用天数（0 为永久）</span>
                            <InputNumber
                                min={0}
                                max={3650}
                                value={reg.defaultTrialDays}
                                onChange={(v) => setReg((prev) => ({ ...prev, defaultTrialDays: Math.max(0, Number(v) || 0) }))}
                                addonAfter="天"
                                className="w-full"
                            />
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">新用户默认每日 AI 额度（留空随全员）</span>
                            <InputNumber
                                min={0}
                                max={100000}
                                value={reg.defaultDailyAiLimit}
                                placeholder="沿用全员默认"
                                onChange={(v) =>
                                    setReg((prev) => ({
                                        ...prev,
                                        defaultDailyAiLimit: v === null || v === undefined ? null : Math.max(0, Math.floor(Number(v))),
                                    }))
                                }
                                addonAfter="次/天"
                                className="w-full"
                            />
                        </div>

                        <div className="flex flex-col gap-1.5">
                            <span className="text-xs font-medium text-muted-foreground">同 IP 每小时注册上限（防刷）</span>
                            <InputNumber
                                min={1}
                                max={200}
                                value={reg.maxPerIpPerHour}
                                onChange={(v) => setReg((prev) => ({ ...prev, maxPerIpPerHour: Math.max(1, Number(v) || 5) }))}
                                addonAfter="人/小时"
                                className="w-full"
                            />
                        </div>
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <span className="text-xs font-medium text-muted-foreground">注册页欢迎提示语（选填，展示在注册表单上方）</span>
                        <Input
                            maxLength={300}
                            value={reg.welcomeNotice}
                            placeholder="例如：欢迎注册无限画布，新用户每日赠送 10 次免费生图与套图体验！"
                            onChange={(e) => setReg((prev) => ({ ...prev, welcomeNotice: e.target.value }))}
                        />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                        <span className="text-xs font-medium text-muted-foreground">兼容通用固定邀请码：</span>
                        <Input
                            value={legacyCode}
                            onChange={(e) => setLegacyCode(e.target.value)}
                            placeholder="留空则仅使用下方批次邀请码"
                            className="w-56"
                        />
                        <Button size="small" loading={savingLegacy} onClick={() => void saveLegacyInvite()}>
                            保存通用码
                        </Button>
                        <Button
                            size="small"
                            type="link"
                            icon={<Link2 className="size-3.5" />}
                            onClick={() => copyText(`${window.location.origin}/login?mode=register`, "已复制自助注册页面链接")}
                        >
                            复制注册页直达链接
                        </Button>
                    </div>
                </div>
            </Card>

            {/* 2. 多批次邀请码管理 */}
            <Card
                size="small"
                title={
                    <span className="inline-flex items-center gap-1.5">
                        <Ticket className="size-4" />
                        <span>批次邀请码管理（共 {codes.length} 个）</span>
                    </span>
                }
                extra={
                    <Space>
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void loadAll()}>
                            刷新
                        </Button>
                        <Button
                            size="small"
                            type="primary"
                            icon={<Plus className="size-3.5" />}
                            onClick={() => {
                                createForm.setFieldsValue({
                                    count: 5,
                                    prefix: "VIP",
                                    maxUses: 1,
                                    trialDays: 0,
                                    dailyAiLimit: null,
                                    note: "",
                                });
                                setCreateOpen(true);
                            }}
                        >
                            生成邀请码
                        </Button>
                    </Space>
                }
            >
                <Typography.Paragraph type="secondary" className="!mb-3 text-xs">
                    支持生成一次性体验码、渠道限量码或专属权益码（即使处于「开放自由注册」模式，用户填写带有专属试用天数/日额度的邀请码也能自动领取对应权益）。
                </Typography.Paragraph>
                <Table
                    size="small"
                    rowKey="code"
                    loading={loading}
                    dataSource={codes}
                    columns={columns}
                    scroll={{ x: 860 }}
                    pagination={{ pageSize: 10, hideOnSinglePage: true }}
                />
            </Card>

            {/* 3. 全站顶部公告条 */}
            <Card
                size="small"
                title={
                    <span className="inline-flex items-center gap-1.5">
                        <Megaphone className="size-4" />
                        <span>全站顶部公告条</span>
                    </span>
                }
                extra={
                    <Button type="primary" icon={<Save className="size-3.5" />} loading={savingAnn} onClick={() => void saveAnnouncementSettings()}>
                        保存公告
                    </Button>
                }
            >
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-4">
                        <div className="flex items-center gap-2">
                            <Switch checked={announcement.enabled} onChange={(enabled) => setAnnouncement((prev) => ({ ...prev, enabled }))} />
                            <span className="text-xs font-medium">{announcement.enabled ? "已开启全站展示" : "已关闭（前台不占位）"}</span>
                        </div>
                        <Select
                            size="small"
                            className="w-36"
                            value={announcement.tone}
                            onChange={(tone) => setAnnouncement((prev) => ({ ...prev, tone }))}
                            options={[
                                { value: "info", label: "常规灰调通知" },
                                { value: "warning", label: "醒目琥珀提醒" },
                            ]}
                        />
                    </div>
                    <Input
                        maxLength={300}
                        value={announcement.text}
                        placeholder="输入公告文案，例如：新上线 1,173 套电商套图广场与一键修图功能，欢迎免费体验！"
                        onChange={(e) => setAnnouncement((prev) => ({ ...prev, text: e.target.value }))}
                    />
                </div>
            </Card>

            {/* 生成邀请码弹窗 */}
            <Modal
                title="生成邀请码"
                open={createOpen}
                onCancel={() => setCreateOpen(false)}
                onOk={() => void handleCreateCodes()}
                confirmLoading={creating}
                okText="立即生成"
                cancelText="取消"
                width={540}
            >
                <div className="mb-4">
                    <Segmented
                        block
                        value={createMode}
                        onChange={(v) => setCreateMode(v as "batch" | "custom")}
                        options={[
                            { value: "batch", label: "批量随机生成（1~50 个）" },
                            { value: "custom", label: "创建单个自定义码" },
                        ]}
                    />
                </div>
                <Form form={createForm} layout="vertical" requiredMark={false}>
                    {createMode === "batch" ? (
                        <div className="grid grid-cols-2 gap-3">
                            <Form.Item name="count" label="生成数量" rules={[{ required: true }]}>
                                <InputNumber min={1} max={50} className="w-full" />
                            </Form.Item>
                            <Form.Item name="prefix" label="前缀（可选）">
                                <Input placeholder="如：VIP / XHS" maxLength={10} />
                            </Form.Item>
                        </div>
                    ) : (
                        <Form.Item
                            name="customCode"
                            label="自定义邀请码"
                            rules={[
                                { required: true, message: "请输入邀请码" },
                                { pattern: /^[a-zA-Z0-9_-]{3,32}$/, message: "3~32 位字母、数字、下划线或短横线" },
                            ]}
                        >
                            <Input placeholder="例如：WELCOME2026" maxLength={32} />
                        </Form.Item>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item name="maxUses" label="单个码最大可用次数（0 为不限）">
                            <InputNumber min={0} max={100000} className="w-full" />
                        </Form.Item>
                        <Form.Item name="expiresAt" label="邀请码过期时间（留空永久）">
                            <DatePicker showTime className="w-full" placeholder="永久有效" />
                        </Form.Item>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <Form.Item name="trialDays" label="注册账号有效期天数（0 沿用默认）">
                            <InputNumber min={0} max={3650} addonAfter="天" className="w-full" />
                        </Form.Item>
                        <Form.Item name="dailyAiLimit" label="注册账号专属日额度（0 不限，留空默认）">
                            <InputNumber min={0} max={100000} addonAfter="次/天" className="w-full" placeholder="默认" />
                        </Form.Item>
                    </div>

                    <Form.Item name="note" label="渠道/用途备注（可选）">
                        <Input placeholder="例如：小红书内测批次 / 合作达人专属" maxLength={200} />
                    </Form.Item>
                </Form>
            </Modal>

            {/* 邀请码分发结果弹窗 */}
            <Modal
                title={`已生成 ${issuedCodes?.length || 0} 个邀请码`}
                open={Boolean(issuedCodes)}
                onCancel={() => setIssuedCodes(null)}
                footer={[
                    <Button
                        key="copy-codes"
                        icon={<Copy className="size-3.5" />}
                        onClick={() => {
                            if (!issuedCodes) return;
                            copyText(issuedCodes.map((c) => c.code).join("\n"), "已复制全部邀请码");
                        }}
                    >
                        复制纯邀请码
                    </Button>,
                    <Button
                        key="copy-links"
                        type="primary"
                        icon={<Link2 className="size-3.5" />}
                        onClick={() => {
                            if (!issuedCodes) return;
                            copyText(
                                issuedCodes.map((c) => `${c.code}  ${inviteRegisterUrl(c.code)}`).join("\n"),
                                "已复制全部邀请注册链接",
                            );
                        }}
                    >
                        复制全部推广注册链接
                    </Button>,
                ]}
                width={560}
            >
                <pre className="thin-scrollbar max-h-64 overflow-auto rounded-xl border border-border bg-secondary/45 p-3 font-mono text-xs leading-6 text-foreground">
                    {(issuedCodes || []).map((c) => `${c.code}  ->  ${inviteRegisterUrl(c.code)}`).join("\n")}
                </pre>
            </Modal>
        </div>
    );
}
