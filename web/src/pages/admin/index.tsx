import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import dayjs, { type Dayjs } from "dayjs";
import {
    App,
    Button,
    Card,
    DatePicker,
    Dropdown,
    Form,
    Input,
    InputNumber,
    Modal,
    Popconfirm,
    Segmented,
    Select,
    Space,
    Statistic,
    Switch,
    Table,
    Tabs,
    Tag,
    Typography,
} from "antd";
import type { MenuProps } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Copy, Download, KeyRound, LogOut, MoreHorizontal, Pencil, RefreshCw, Search, Shield, Trash2, UserCheck, UserPlus, Users, UserX, Wand2 } from "lucide-react";

import { useCopyText } from "@/hooks/use-copy-text";
import { AdminAiUsageTab } from "@/pages/admin/admin-ai-usage-tab";
import { AdminModelConfigTab } from "@/pages/admin/admin-model-config-tab";
import { AdminRegistrationTab } from "@/pages/admin/admin-registration-tab";
import { serverFetch, serverJsonInit } from "@/services/api/server-client";

type AdminUser = {
    id: string;
    username: string;
    role: string;
    disabled: boolean;
    note: string;
    expiresAt: string | null;
    expired: boolean;
    lastLoginAt: string | null;
    dailyAiLimit: number | null;
    effectiveDailyLimit: number;
    limitSource: "admin" | "user" | "global" | "none";
    approvalStatus?: "approved" | "pending" | "rejected";
    registerSource?: string;
    todayAiCalls: number;
    createdAt: string;
    projects: number;
    hasConfig?: boolean;
};

type IssuedAccountItem = {
    username: string;
    password: string;
    role: string;
    note?: string;
    expiresAt?: string | null;
    configCopied?: boolean;
};

type IssuedBatchModal = {
    title: string;
    items: IssuedAccountItem[];
};

type UsageRow = { id: string; username: string; projects: number; logs: number; assets: number; fileBytes: number };
type UsageData = { perUser: UsageRow[]; totals: { projects: number; logs: number; assets: number; fileBytes: number; users: number } };
type AuditEvent = { actor: string; action: string; target: string; detail: string; createdAt: string };
type BackupInfo = { name: string; size: number; createdAt: string };

function generateStrongPassword(length = 12) {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const bytes = new Uint32Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (v) => chars[v % chars.length]).join("");
}

function formatBytes(bytes: number) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDateTime(iso: string | null | undefined, emptyText = "—") {
    if (!iso) return emptyText;
    const d = dayjs(iso);
    return d.isValid() ? d.format("YYYY-MM-DD HH:mm") : emptyText;
}

function formatExpiryLabel(iso: string | null | undefined) {
    if (!iso) return "永久有效";
    const d = dayjs(iso);
    return d.isValid() ? d.format("YYYY-MM-DD HH:mm") : "永久有效";
}

function formatAdminError(error: unknown): string {
    const raw = error instanceof Error ? error.message : "操作失败";
    if (raw === "last-admin") return "不能停用、降级或过期最后一位有效管理员";
    if (raw === "admin-config-missing") return "尚未保存模型与渠道配置，请先在「管理后台 → 模型与渠道」中保存一次";
    if (raw === "username-taken") return "该用户名已存在";
    if (raw.startsWith("username-taken:")) return `以下用户名已被占用：${raw.slice("username-taken:".length)}`;
    if (raw.startsWith("invalid-username:")) return `以下用户名格式不合法（需 2~32 位字母/数字/下划线/中划线）：${raw.slice("invalid-username:".length)}`;
    if (raw.startsWith("duplicate-username:")) return `列表中存在重复用户名：${raw.slice("duplicate-username:".length)}`;
    if (raw === "invalid-batch-size") return "单次批量创建支持 1~100 个账号";
    if (raw === "invalid-expires-at") return "有效期格式不正确";
    if (raw === "confirm-username-mismatch") return "输入的确认用户名不匹配";
    return raw;
}

function parseBatchLines(text: string): Array<{ username: string; note: string }> {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return lines.map((line) => {
        const match = line.match(/^([^\s,，\t]+)(?:[\s,，\t]+(.+))?$/);
        if (!match) return { username: line, note: "" };
        return { username: match[1].trim(), note: (match[2] || "").trim() };
    });
}

function buildPrefixItems(prefix: string, start: number, count: number, notePrefix: string): Array<{ username: string; note: string }> {
    const cleanPrefix = prefix.trim();
    const safeCount = Math.max(0, Math.min(100, Math.floor(count || 0)));
    const safeStart = Math.max(1, Math.floor(start || 1));
    const width = Math.max(2, String(safeStart + safeCount - 1).length);
    const cleanNote = notePrefix.trim();
    return Array.from({ length: safeCount }, (_, idx) => {
        const seq = String(safeStart + idx).padStart(width, "0");
        return {
            username: `${cleanPrefix}${seq}`,
            note: cleanNote ? `${cleanNote} #${seq}` : "",
        };
    });
}

function downloadCsv(filename: string, items: IssuedAccountItem[], loginUrl: string) {
    const escapeCell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const headers = ["登录地址", "用户名", "初始密码", "角色", "备注/归属人", "有效期", "已同步模型配置"];
    const rows = items.map((item) => [
        loginUrl,
        item.username,
        item.password,
        item.role === "admin" ? "管理员" : "普通用户",
        item.note || "",
        formatExpiryLabel(item.expiresAt),
        item.configCopied ? "是" : "否",
    ]);
    const csv = `\uFEFF${[headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function ExpiryQuickSelect({ value, onChange }: { value: Dayjs | null; onChange: (next: Dayjs | null) => void }) {
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
                <Button size="small" type={!value ? "primary" : "default"} onClick={() => onChange(null)}>
                    永久有效
                </Button>
                <Button size="small" onClick={() => onChange(dayjs().add(7, "day").endOf("day"))}>
                    7 天
                </Button>
                <Button size="small" onClick={() => onChange(dayjs().add(30, "day").endOf("day"))}>
                    30 天
                </Button>
                <Button size="small" onClick={() => onChange(dayjs().add(90, "day").endOf("day"))}>
                    90 天
                </Button>
                <Button size="small" onClick={() => onChange(dayjs().add(1, "year").endOf("day"))}>
                    1 年
                </Button>
            </div>
            <DatePicker
                showTime={{ format: "HH:mm" }}
                format="YYYY-MM-DD HH:mm"
                value={value}
                onChange={(val) => onChange(val)}
                placeholder="留空表示永久有效"
                className="w-full"
            />
        </div>
    );
}

function DailyLimitQuickInput({
    value,
    globalLimit,
    onChange,
}: {
    value: number | null;
    globalLimit: number;
    onChange: (next: number | null) => void;
}) {
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
                <Button size="small" type={value === null ? "primary" : "default"} onClick={() => onChange(null)}>
                    跟随全局{globalLimit > 0 ? ` (${globalLimit})` : " (不限)"}
                </Button>
                <Button size="small" type={value === 30 ? "primary" : "default"} onClick={() => onChange(30)}>
                    30 次/天
                </Button>
                <Button size="small" type={value === 100 ? "primary" : "default"} onClick={() => onChange(100)}>
                    100 次/天
                </Button>
                <Button size="small" type={value === 0 ? "primary" : "default"} onClick={() => onChange(0)}>
                    专属不限
                </Button>
            </div>
            <InputNumber
                min={0}
                max={1000000}
                value={value}
                onChange={(val) => onChange(val === null || val === undefined ? null : Math.max(0, Math.floor(Number(val))))}
                placeholder="留空跟随全局，填 0 为不限制"
                addonAfter="次 / 天"
                className="w-full"
            />
        </div>
    );
}

function AdminUsersTab() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    const copyText = useCopyText();

    const [users, setUsers] = useState<AdminUser[]>([]);
    const [globalDailyLimit, setGlobalDailyLimit] = useState(0);
    const [loading, setLoading] = useState(false);
    const [searchText, setSearchText] = useState("");
    const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "active" | "admin" | "expired" | "disabled">("all");
    const [selectedRowKeys, setSelectedRowKeys] = useState<string[]>([]);
    const [bulkLimitModalOpen, setBulkLimitModalOpen] = useState(false);
    const [bulkLimitValue, setBulkLimitValue] = useState<number | null>(null);
    const [bulkExtendModalOpen, setBulkExtendModalOpen] = useState(false);
    const [bulkExtendDays, setBulkExtendDays] = useState<number>(30);

    // Create single user
    const [createOpen, setCreateOpen] = useState(false);
    const [createExpiry, setCreateExpiry] = useState<Dayjs | null>(null);
    const [createDailyLimit, setCreateDailyLimit] = useState<number | null>(null);
    const [createForm] = Form.useForm<{ username: string; password: string; role: string; note: string; copyConfig: boolean }>();

    // Batch create users
    const [batchOpen, setBatchOpen] = useState(false);
    const [batchMode, setBatchMode] = useState<"prefix" | "lines">("prefix");
    const [batchPrefix, setBatchPrefix] = useState("studio_");
    const [batchStart, setBatchStart] = useState(1);
    const [batchCount, setBatchCount] = useState(5);
    const [batchNotePrefix, setBatchNotePrefix] = useState("");
    const [batchLinesText, setBatchLinesText] = useState("");
    const [batchRole, setBatchRole] = useState<"user" | "admin">("user");
    const [batchCopyConfig, setBatchCopyConfig] = useState(true);
    const [batchExpiry, setBatchExpiry] = useState<Dayjs | null>(null);
    const [batchDailyLimit, setBatchDailyLimit] = useState<number | null>(null);
    const [batchSubmitting, setBatchSubmitting] = useState(false);

    // Edit user note, expiry & daily limit
    const [editTarget, setEditTarget] = useState<AdminUser | null>(null);
    const [editNote, setEditNote] = useState("");
    const [editExpiry, setEditExpiry] = useState<Dayjs | null>(null);
    const [editDailyLimit, setEditDailyLimit] = useState<number | null>(null);

    // Reset password & delete
    const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);
    const [resetForm] = Form.useForm<{ password: string }>();
    const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);
    const [deleteConfirmInput, setDeleteConfirmInput] = useState("");

    // Issued accounts delivery modal
    const [issuedModal, setIssuedModal] = useState<IssuedBatchModal | null>(null);

    // Settings
    const [inviteCode, setInviteCode] = useState("");
    const [inviteInput, setInviteInput] = useState("");
    const [quotaMb, setQuotaMb] = useState(0);
    const [quotaInput, setQuotaInput] = useState("0");

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const [usersData, inviteData, quotaData] = await Promise.all([
                serverFetch<{ users: AdminUser[]; globalDailyLimit?: number }>("/api/admin/users"),
                serverFetch<{ inviteCode: string }>("/api/admin/invite-code"),
                serverFetch<{ quotaMb: number }>("/api/admin/quota"),
            ]);
            setUsers(usersData.users);
            setGlobalDailyLimit(usersData.globalDailyLimit || 0);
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

    const act = async <T,>(fn: () => Promise<T>, successText?: string): Promise<T | undefined> => {
        try {
            const res = await fn();
            if (successText) message.success(successText);
            await refresh();
            return res;
        } catch (error) {
            message.error(formatAdminError(error));
            return undefined;
        }
    };

    const stats = useMemo(() => {
        const total = users.length;
        const pending = users.filter((u) => u.approvalStatus === "pending").length;
        const active = users.filter((u) => u.approvalStatus !== "pending" && u.approvalStatus !== "rejected" && !u.disabled && !u.expired).length;
        const inactive = total - active;
        const configured = users.filter((u) => u.hasConfig).length;
        return { total, pending, active, inactive, configured };
    }, [users]);

    const filteredUsers = useMemo(() => {
        const keyword = searchText.trim().toLowerCase();
        return users.filter((u) => {
            if (statusFilter === "pending" && u.approvalStatus !== "pending") return false;
            if (statusFilter === "active" && (u.disabled || u.expired || u.approvalStatus === "pending" || u.approvalStatus === "rejected")) return false;
            if (statusFilter === "admin" && u.role !== "admin") return false;
            if (statusFilter === "expired" && !u.expired) return false;
            if (statusFilter === "disabled" && !u.disabled) return false;
            if (!keyword) return true;
            return (
                u.username.toLowerCase().includes(keyword) ||
                (u.note || "").toLowerCase().includes(keyword) ||
                (u.registerSource || "").toLowerCase().includes(keyword)
            );
        });
    }, [users, searchText, statusFilter]);

    const runBulkAction = async (payload: Record<string, unknown>, successText: string) => {
        if (!selectedRowKeys.length) return;
        const res = await act(
            () => serverFetch<{ affected: number }>("/api/admin/users/bulk", serverJsonInit("POST", { ids: selectedRowKeys, ...payload })),
        );
        if (res) {
            message.success(`${successText}（已处理 ${res.affected} 个账号）`);
            setSelectedRowKeys([]);
        }
    };

    const batchPreviewItems = useMemo(() => {
        if (batchMode === "prefix") {
            return batchPrefix.trim() ? buildPrefixItems(batchPrefix, batchStart, batchCount, batchNotePrefix) : [];
        }
        return parseBatchLines(batchLinesText);
    }, [batchMode, batchPrefix, batchStart, batchCount, batchNotePrefix, batchLinesText]);

    const loginUrl = `${window.location.origin}/login`;

    const formatDeliveryText = (items: IssuedAccountItem[]) => {
        if (items.length === 1) {
            const account = items[0];
            return [
                `无限画布登录地址：${loginUrl}`,
                `账号：${account.username}`,
                `密码：${account.password}`,
                `角色：${account.role === "admin" ? "管理员" : "普通用户"}`,
                account.note ? `备注：${account.note}` : "",
                `有效期：${formatExpiryLabel(account.expiresAt)}`,
                account.configCopied ? "说明：已同步默认模型与生图渠道，登录后可直接使用，建议在左上角菜单自行修改密码。" : "说明：登录后可在左上角菜单自行修改密码。",
            ]
                .filter(Boolean)
                .join("\n");
        }
        const header = [
            `无限画布登录地址：${loginUrl}`,
            `本次共分配 ${items.length} 个账号（有效期：${formatExpiryLabel(items[0]?.expiresAt)}）：`,
            "",
        ];
        const rows = items.map(
            (item, idx) =>
                `${idx + 1}. 账号：${item.username}  ｜  密码：${item.password}${item.note ? `  ｜  备注：${item.note}` : ""}`,
        );
        return [...header, ...rows, "", "提示：成员登录后可在左上角账号菜单自行修改密码。"].join("\n");
    };

    const handleBatchSubmit = async () => {
        if (!batchPreviewItems.length) {
            message.warning("请先填写有效的账号前缀或粘贴账号名单");
            return;
        }
        if (batchPreviewItems.length > 100) {
            message.warning("单次最多批量创建 100 个账号");
            return;
        }
        setBatchSubmitting(true);
        try {
            const res = await serverFetch<{ created: IssuedAccountItem[] }>(
                "/api/admin/users/batch",
                serverJsonInit("POST", {
                    items: batchPreviewItems,
                    role: batchRole,
                    copyConfig: batchCopyConfig,
                    expiresAt: batchExpiry ? batchExpiry.toISOString() : null,
                    dailyAiLimit: batchDailyLimit,
                }),
            );
            message.success(`成功创建 ${res.created.length} 个账号`);
            setBatchOpen(false);
            setIssuedModal({
                title: `已批量生成 ${res.created.length} 个账号，可一键复制或导出交付`,
                items: res.created,
            });
            await refresh();
        } catch (error) {
            message.error(formatAdminError(error));
        } finally {
            setBatchSubmitting(false);
        }
    };

    const columns: ColumnsType<AdminUser> = [
        {
            title: "账号与备注",
            dataIndex: "username",
            key: "username",
            width: 210,
            render: (username: string, record) => (
                <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{username}</span>
                        <Tag color={record.role === "admin" ? "gold" : "default"} className="m-0 text-[11px]">
                            {record.role === "admin" ? t("admin.users.admin") : t("admin.users.user")}
                        </Tag>
                    </div>
                    {record.note ? <div className="mt-0.5 truncate text-xs text-muted-foreground">{record.note}</div> : null}
                </div>
            ),
        },
        {
            title: "状态与有效期",
            key: "status",
            width: 175,
            render: (_, record) => (
                <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1">
                        {record.approvalStatus === "pending" ? (
                            <Tag color="processing" className="m-0">
                                待审核
                            </Tag>
                        ) : record.approvalStatus === "rejected" ? (
                            <Tag color="red" className="m-0">
                                已驳回
                            </Tag>
                        ) : record.disabled ? (
                            <Tag color="red" className="m-0">
                                已禁用
                            </Tag>
                        ) : record.expired ? (
                            <Tag color="orange" className="m-0">
                                已过期
                            </Tag>
                        ) : (
                            <Tag color="green" className="m-0">
                                正常
                            </Tag>
                        )}
                        <Tag className="m-0 text-[10px]">
                            {record.registerSource === "self"
                                ? "自由注册"
                                : record.registerSource?.startsWith("invite:")
                                  ? `邀请码 ${record.registerSource.slice(7)}`
                                  : record.registerSource === "setup"
                                    ? "初始化"
                                    : "后台创建"}
                        </Tag>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                        {record.expiresAt ? `至 ${formatDateTime(record.expiresAt)}` : "永久有效"}
                    </div>
                </div>
            ),
        },
        {
            title: "最近登录",
            dataIndex: "lastLoginAt",
            key: "lastLoginAt",
            width: 140,
            render: (val: string | null) => (
                <span className="text-xs text-muted-foreground">{formatDateTime(val, "尚未登录")}</span>
            ),
        },
        {
            title: "今日调用 / 限额",
            key: "dailyLimit",
            width: 155,
            render: (_, record) => {
                if (record.role === "admin") {
                    return <span className="text-xs text-muted-foreground">{record.todayAiCalls} 次 · 管理员不限</span>;
                }
                if (!record.effectiveDailyLimit) {
                    return <span className="text-xs text-muted-foreground">{record.todayAiCalls} 次 · 不限</span>;
                }
                const reached = record.todayAiCalls >= record.effectiveDailyLimit;
                return (
                    <div className="flex items-center gap-1.5">
                        <span className={`text-xs font-medium ${reached ? "text-red-500" : "text-foreground"}`}>
                            {record.todayAiCalls} / {record.effectiveDailyLimit}
                        </span>
                        <Tag color={record.limitSource === "user" ? "blue" : "default"} className="m-0 text-[10px]">
                            {record.limitSource === "user" ? "专属" : "全局"}
                        </Tag>
                    </div>
                );
            },
        },
        { title: t("admin.users.projects"), dataIndex: "projects", key: "projects", width: 76 },
        {
            title: t("admin.users.enabled"),
            dataIndex: "disabled",
            key: "disabled",
            width: 76,
            render: (disabled: boolean, record) => (
                <Switch
                    size="small"
                    checked={!disabled}
                    onChange={(checked) =>
                        act(
                            () => serverFetch(`/api/admin/users/${record.id}/${checked ? "enable" : "disable"}`, serverJsonInit("POST", {})),
                            t("admin.users.statusUpdated"),
                        )
                    }
                />
            ),
        },
        {
            title: t("admin.users.actions"),
            key: "actions",
            width: 240,
            render: (_, record) => {
                const moreItems: MenuProps["items"] = [
                    {
                        key: "sync",
                        icon: <RefreshCw className="size-3.5" />,
                        label: "同步我的模型配置",
                        onClick: () =>
                            modal.confirm({
                                title: `将当前管理员的模型渠道同步给「${record.username}」？`,
                                okText: "同步",
                                cancelText: "取消",
                                onOk: () =>
                                    act(
                                        () => serverFetch(`/api/admin/users/${record.id}/sync-config`, serverJsonInit("POST", {})),
                                        `已同步模型配置给 ${record.username}`,
                                    ),
                            }),
                    },
                    {
                        key: "kick",
                        icon: <LogOut className="size-3.5" />,
                        label: "强制下线（清空登录态）",
                        onClick: () =>
                            act(
                                () => serverFetch(`/api/admin/users/${record.id}/kick`, serverJsonInit("POST", {})),
                                `已清空 ${record.username} 的在线会话`,
                            ),
                    },
                    {
                        key: "role",
                        icon: <Shield className="size-3.5" />,
                        label: record.role === "admin" ? t("admin.users.demote") : t("admin.users.promote"),
                        onClick: () =>
                            modal.confirm({
                                title: record.role === "admin" ? t("admin.users.demoteConfirm") : t("admin.users.promoteConfirm"),
                                content: record.username,
                                onOk: () =>
                                    act(
                                        () =>
                                            serverFetch(
                                                `/api/admin/users/${record.id}/role`,
                                                serverJsonInit("POST", { role: record.role === "admin" ? "user" : "admin" }),
                                            ),
                                        t("admin.users.roleUpdated"),
                                    ),
                            }),
                    },
                    { type: "divider" },
                    {
                        key: "delete",
                        danger: true,
                        disabled: record.role === "admin",
                        icon: <Trash2 className="size-3.5" />,
                        label: t("admin.users.delete"),
                        onClick: () => {
                            setDeleteConfirmInput("");
                            setDeleteTarget(record);
                        },
                    },
                ];

                return (
                    <Space size={6}>
                        {record.approvalStatus === "pending" ? (
                            <>
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<UserCheck className="size-3.5" />}
                                    onClick={() =>
                                        void act(
                                            () => serverFetch(`/api/admin/users/${record.id}/approve`, serverJsonInit("POST", {})),
                                            `已通过「${record.username}」的注册申请`,
                                        )
                                    }
                                >
                                    通过
                                </Button>
                                <Button
                                    size="small"
                                    danger
                                    icon={<UserX className="size-3.5" />}
                                    onClick={() =>
                                        void act(
                                            () => serverFetch(`/api/admin/users/${record.id}/reject`, serverJsonInit("POST", {})),
                                            `已驳回「${record.username}」的注册申请`,
                                        )
                                    }
                                >
                                    驳回
                                </Button>
                            </>
                        ) : (
                            <>
                                <Button
                                    size="small"
                                    icon={<Pencil className="size-3.5" />}
                                    onClick={() => {
                                        setEditTarget(record);
                                        setEditNote(record.note || "");
                                        setEditExpiry(record.expiresAt ? dayjs(record.expiresAt) : null);
                                        setEditDailyLimit(record.dailyAiLimit ?? null);
                                    }}
                                >
                                    编辑
                                </Button>
                                <Button
                                    size="small"
                                    icon={<KeyRound className="size-3.5" />}
                                    onClick={() => {
                                        setResetTarget(record);
                                        resetForm.setFieldsValue({ password: generateStrongPassword() });
                                    }}
                                >
                                    改密
                                </Button>
                            </>
                        )}
                        <Dropdown trigger={["click"]} menu={{ items: moreItems }}>
                            <Button size="small" icon={<MoreHorizontal className="size-3.5" />} />
                        </Dropdown>
                    </Space>
                );
            },
        },
    ];

    return (
        <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Card size="small" className="rounded-2xl">
                    <Statistic title="账号总数" value={stats.total} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="正常可用" value={stats.active} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="禁用 / 已过期" value={stats.inactive} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="已配模型渠道" value={stats.configured} />
                </Card>
            </div>

            <Card
                size="small"
                title={t("admin.users.title")}
                extra={
                    <Space size={8} wrap>
                        <Popconfirm
                            title="将当前管理员的模型渠道与默认模型同步给所有其他账号？"
                            description="会覆盖其他成员当前的模型渠道配置，使其开箱即用。"
                            okText="立即同步"
                            cancelText="取消"
                            onConfirm={() =>
                                act(() => serverFetch<{ updated: number }>("/api/admin/users/sync-config-all", serverJsonInit("POST", {}))).then((res) => {
                                    if (res) message.success(`已为 ${res.updated} 个账号同步最新模型配置`);
                                })
                            }
                        >
                            <Button size="small" icon={<RefreshCw className="size-3.5" />}>
                                同步配置给全部成员
                            </Button>
                        </Popconfirm>
                        <Button
                            size="small"
                            icon={<Users className="size-3.5" />}
                            onClick={() => {
                                setBatchMode("prefix");
                                setBatchPrefix("studio_");
                                setBatchStart(1);
                                setBatchCount(5);
                                setBatchNotePrefix("");
                                setBatchLinesText("");
                                setBatchRole("user");
                                setBatchCopyConfig(true);
                                setBatchExpiry(null);
                                setBatchDailyLimit(null);
                                setBatchOpen(true);
                            }}
                        >
                            批量分配账号
                        </Button>
                        <Button
                            type="primary"
                            size="small"
                            icon={<UserPlus className="size-3.5" />}
                            onClick={() => {
                                setCreateExpiry(null);
                                setCreateDailyLimit(null);
                                setCreateOpen(true);
                                createForm.setFieldsValue({
                                    username: "",
                                    password: generateStrongPassword(),
                                    role: "user",
                                    note: "",
                                    copyConfig: true,
                                });
                            }}
                        >
                            {t("admin.users.create")}
                        </Button>
                    </Space>
                }
            >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <Input
                        allowClear
                        prefix={<Search className="size-3.5 text-muted-foreground" />}
                        placeholder="搜索用户名或备注归属人..."
                        value={searchText}
                        onChange={(event) => setSearchText(event.target.value)}
                        className="w-64"
                    />
                    <Segmented
                        size="small"
                        value={statusFilter}
                        onChange={(val) => setStatusFilter(val as typeof statusFilter)}
                        options={[
                            { label: `全部 (${users.length})`, value: "all" },
                            ...(stats.pending > 0 ? [{ label: `待审核 (${stats.pending})`, value: "pending" }] : [{ label: "待审核", value: "pending" }]),
                            { label: "正常", value: "active" },
                            { label: "管理员", value: "admin" },
                            { label: "已过期", value: "expired" },
                            { label: "已禁用", value: "disabled" },
                        ]}
                    />
                </div>
                {selectedRowKeys.length > 0 ? (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/50 px-3 py-2 text-xs">
                        <span className="font-medium text-foreground">已选中 {selectedRowKeys.length} 个账号</span>
                        <Space wrap size={6}>
                            <Button size="small" type="primary" onClick={() => void runBulkAction({ action: "approve" }, "已批量通过审核")}>
                                批量通过审核
                            </Button>
                            <Button size="small" onClick={() => void runBulkAction({ action: "enable" }, "已批量启用")}>
                                批量启用
                            </Button>
                            <Button size="small" danger onClick={() => void runBulkAction({ action: "disable" }, "已批量禁用并下线")}>
                                批量禁用
                            </Button>
                            <Button size="small" onClick={() => setBulkExtendModalOpen(true)}>
                                批量续期
                            </Button>
                            <Button
                                size="small"
                                onClick={() => {
                                    setBulkLimitValue(null);
                                    setBulkLimitModalOpen(true);
                                }}
                            >
                                批量调日额度
                            </Button>
                            <Button size="small" type="text" onClick={() => setSelectedRowKeys([])}>
                                取消选择
                            </Button>
                        </Space>
                    </div>
                ) : null}
                <Table
                    rowKey="id"
                    rowSelection={{
                        selectedRowKeys,
                        onChange: (keys) => setSelectedRowKeys(keys.map(String)),
                    }}
                    columns={columns}
                    dataSource={filteredUsers}
                    loading={loading}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 1020 }}
                />
            </Card>

            <Modal
                title={`批量续期（已选 ${selectedRowKeys.length} 个账号）`}
                open={bulkExtendModalOpen}
                onCancel={() => setBulkExtendModalOpen(false)}
                onOk={() => {
                    setBulkExtendModalOpen(false);
                    void runBulkAction({ action: "extend_days", days: bulkExtendDays }, `已批量续期 ${bulkExtendDays} 天`);
                }}
                okText="确认续期"
                cancelText="取消"
            >
                <div className="space-y-2 py-2">
                    <div className="text-xs text-muted-foreground">在原有效期（若已过期则从当前时间算起）基础上顺延指定天数：</div>
                    <InputNumber
                        min={1}
                        max={3650}
                        value={bulkExtendDays}
                        onChange={(v) => setBulkExtendDays(Math.max(1, Number(v) || 30))}
                        addonAfter="天"
                        className="w-48"
                    />
                </div>
            </Modal>

            <Modal
                title={`批量调整每日 AI 限额（已选 ${selectedRowKeys.length} 个账号）`}
                open={bulkLimitModalOpen}
                onCancel={() => setBulkLimitModalOpen(false)}
                onOk={() => {
                    setBulkLimitModalOpen(false);
                    void runBulkAction({ action: "set_daily_limit", dailyAiLimit: bulkLimitValue }, "已批量更新每日调用限额");
                }}
                okText="确认保存"
                cancelText="取消"
            >
                <div className="space-y-2 py-2">
                    <div className="text-xs text-muted-foreground">留空表示沿用全员默认限额；填 0 表示不限制；填正整数表示单人每天最多调用次数：</div>
                    <InputNumber
                        min={0}
                        max={100000}
                        value={bulkLimitValue}
                        placeholder="留空沿用全员默认"
                        onChange={(v) => setBulkLimitValue(v === null || v === undefined ? null : Math.max(0, Math.floor(Number(v))))}
                        addonAfter="次/天"
                        className="w-56"
                    />
                </div>
            </Modal>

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

            {/* 单个新建账号弹窗 */}
            <Modal
                title={t("admin.users.create")}
                open={createOpen}
                onCancel={() => setCreateOpen(false)}
                okText="创建并生成交付信息"
                onOk={() =>
                    createForm.validateFields().then(async (values) => {
                        const expiresAt = createExpiry ? createExpiry.toISOString() : null;
                        const res = await act(
                            () =>
                                serverFetch<{ id: string; username: string; role: string; note: string; expiresAt: string | null; configCopied: boolean }>(
                                    "/api/admin/users",
                                    serverJsonInit("POST", { ...values, expiresAt, dailyAiLimit: createDailyLimit }),
                                ),
                            t("admin.users.created"),
                        );
                        if (res) {
                            setCreateOpen(false);
                            setIssuedModal({
                                title: "账号创建成功，可一键复制发给成员",
                                items: [
                                    {
                                        username: values.username.trim(),
                                        password: values.password,
                                        role: values.role,
                                        note: values.note?.trim(),
                                        expiresAt: res.expiresAt,
                                        configCopied: res.configCopied,
                                    },
                                ],
                            });
                        }
                    })
                }
            >
                <Form form={createForm} layout="vertical" initialValues={{ role: "user", copyConfig: true, note: "" }}>
                    <Form.Item
                        name="username"
                        label={t("auth.username")}
                        extra="2~32 位字母、数字、下划线或中划线"
                        rules={[{ required: true, pattern: /^[a-zA-Z0-9_-]{2,32}$/, message: "请输入 2~32 位字母、数字、下划线或中划线" }]}
                    >
                        <Input autoComplete="off" placeholder="例如：design_01" />
                    </Form.Item>
                    <Form.Item label={t("auth.password")} required>
                        <div className="flex items-center gap-2">
                            <Form.Item name="password" noStyle rules={[{ required: true, min: 6, message: "密码至少 6 位" }]}>
                                <Input.Password autoComplete="new-password" />
                            </Form.Item>
                            <Button icon={<Wand2 className="size-3.5" />} onClick={() => createForm.setFieldValue("password", generateStrongPassword())}>
                                随机密码
                            </Button>
                        </div>
                    </Form.Item>
                    <Form.Item name="note" label="备注 / 归属人">
                        <Input maxLength={200} placeholder="例如：设计部-张三 / 电商客户试用" />
                    </Form.Item>
                    <Form.Item label="账号有效期">
                        <ExpiryQuickSelect value={createExpiry} onChange={setCreateExpiry} />
                    </Form.Item>
                    <Form.Item label="每日 AI 调用限额">
                        <DailyLimitQuickInput value={createDailyLimit} globalLimit={globalDailyLimit} onChange={setCreateDailyLimit} />
                    </Form.Item>
                    <Form.Item name="role" label={t("admin.users.role")}>
                        <Select style={{ width: 160 }} options={[{ value: "user", label: t("admin.users.user") }, { value: "admin", label: t("admin.users.admin") }]} />
                    </Form.Item>
                    <Form.Item
                        name="copyConfig"
                        label="同步分配我的模型与渠道配置"
                        valuePropName="checked"
                        extra="开启后，该账号首次登录即可直接使用你已配置好的生图与多模态渠道，无需自行填写密钥。"
                    >
                        <Switch />
                    </Form.Item>
                </Form>
            </Modal>

            {/* 批量分配账号弹窗 */}
            <Modal
                title="批量分配账号"
                open={batchOpen}
                width={580}
                confirmLoading={batchSubmitting}
                okText={`立即生成${batchPreviewItems.length ? ` (${batchPreviewItems.length} 个)` : ""}`}
                cancelText="取消"
                onCancel={() => setBatchOpen(false)}
                onOk={() => void handleBatchSubmit()}
            >
                <div className="space-y-4 pt-2">
                    <Segmented
                        block
                        value={batchMode}
                        onChange={(val) => setBatchMode(val as "prefix" | "lines")}
                        options={[
                            { label: "按前缀自动编号", value: "prefix" },
                            { label: "粘贴名单批量创建", value: "lines" },
                        ]}
                    />

                    {batchMode === "prefix" ? (
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <div>
                                <div className="mb-1 text-xs font-medium text-foreground">账号前缀</div>
                                <Input value={batchPrefix} onChange={(e) => setBatchPrefix(e.target.value)} placeholder="如 studio_" />
                            </div>
                            <div>
                                <div className="mb-1 text-xs font-medium text-foreground">起始编号</div>
                                <InputNumber min={1} max={9999} value={batchStart} onChange={(v) => setBatchStart(v || 1)} className="w-full" />
                            </div>
                            <div>
                                <div className="mb-1 text-xs font-medium text-foreground">生成数量（1~100）</div>
                                <InputNumber min={1} max={100} value={batchCount} onChange={(v) => setBatchCount(v || 1)} className="w-full" />
                            </div>
                            <div className="sm:col-span-3">
                                <div className="mb-1 text-xs font-medium text-foreground">统一备注前缀（可选）</div>
                                <Input value={batchNotePrefix} onChange={(e) => setBatchNotePrefix(e.target.value)} placeholder="例如：视觉组体验账号" />
                            </div>
                        </div>
                    ) : (
                        <div>
                            <div className="mb-1 text-xs font-medium text-foreground">每行一个账号（支持「用户名 备注」或「用户名,备注」）</div>
                            <Input.TextArea
                                rows={5}
                                value={batchLinesText}
                                onChange={(e) => setBatchLinesText(e.target.value)}
                                placeholder={"zhangsan 设计部-张三\nlisi 运营部-李四\nclient_01 试用客户A"}
                            />
                        </div>
                    )}

                    <div className="rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                        预计生成 <span className="font-semibold text-foreground">{batchPreviewItems.length}</span> 个账号
                        {batchPreviewItems.length > 0 ? (
                            <span>
                                ：{batchPreviewItems.slice(0, 4).map((i) => i.username).join("、")}
                                {batchPreviewItems.length > 4 ? ` 等共 ${batchPreviewItems.length} 个` : ""}
                            </span>
                        ) : null}
                    </div>

                    <div>
                        <div className="mb-1.5 text-xs font-medium text-foreground">统一有效期</div>
                        <ExpiryQuickSelect value={batchExpiry} onChange={setBatchExpiry} />
                    </div>

                    <div>
                        <div className="mb-1.5 text-xs font-medium text-foreground">统一每日 AI 调用限额</div>
                        <DailyLimitQuickInput value={batchDailyLimit} globalLimit={globalDailyLimit} onChange={setBatchDailyLimit} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-foreground">账号角色</span>
                            <Select
                                size="small"
                                style={{ width: 120 }}
                                value={batchRole}
                                onChange={(val) => setBatchRole(val)}
                                options={[{ value: "user", label: t("admin.users.user") }, { value: "admin", label: t("admin.users.admin") }]}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <Switch size="small" checked={batchCopyConfig} onChange={setBatchCopyConfig} />
                            <span className="text-xs text-foreground">自动同步我的模型与渠道配置</span>
                        </div>
                    </div>
                </div>
            </Modal>

            {/* 编辑备注与有效期弹窗 */}
            <Modal
                title={`编辑账号 - ${editTarget?.username || ""}`}
                open={Boolean(editTarget)}
                okText="保存修改"
                cancelText="取消"
                onCancel={() => setEditTarget(null)}
                onOk={async () => {
                    if (!editTarget) return;
                    const res = await act(
                        () =>
                            serverFetch(
                                `/api/admin/users/${editTarget.id}`,
                                serverJsonInit("PATCH", {
                                    note: editNote,
                                    expiresAt: editExpiry ? editExpiry.toISOString() : null,
                                    dailyAiLimit: editDailyLimit,
                                }),
                            ),
                        "账号信息已更新",
                    );
                    if (res) setEditTarget(null);
                }}
            >
                <div className="space-y-4 pt-2">
                    <div>
                        <div className="mb-1 text-xs font-medium text-foreground">备注 / 归属人</div>
                        <Input maxLength={200} value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="记录这个账号分给了谁" />
                    </div>
                    <div>
                        <div className="mb-1.5 text-xs font-medium text-foreground">账号有效期（到期后自动禁止登录并踢下线）</div>
                        <ExpiryQuickSelect value={editExpiry} onChange={setEditExpiry} />
                    </div>
                    {editTarget?.role !== "admin" ? (
                        <div>
                            <div className="mb-1.5 text-xs font-medium text-foreground">每日 AI 调用限额（北京时间每日 00:00 清零）</div>
                            <DailyLimitQuickInput value={editDailyLimit} globalLimit={globalDailyLimit} onChange={setEditDailyLimit} />
                        </div>
                    ) : null}
                </div>
            </Modal>

            {/* 重置密码弹窗 */}
            <Modal
                title={`${t("admin.users.resetPassword")} - ${resetTarget?.username || ""}`}
                open={Boolean(resetTarget)}
                onCancel={() => setResetTarget(null)}
                okText="确认重置"
                onOk={() =>
                    resetForm.validateFields().then(async (values) => {
                        if (!resetTarget) return;
                        const res = await act(
                            () => serverFetch(`/api/admin/users/${resetTarget.id}/reset-password`, serverJsonInit("POST", values)),
                            t("admin.users.passwordReset"),
                        );
                        if (res) {
                            const target = resetTarget;
                            setResetTarget(null);
                            setIssuedModal({
                                title: "密码已重置，对方需使用新密码重新登录",
                                items: [
                                    {
                                        username: target.username,
                                        password: values.password,
                                        role: target.role,
                                        note: target.note,
                                        expiresAt: target.expiresAt,
                                    },
                                ],
                            });
                        }
                    })
                }
            >
                <Form form={resetForm} layout="vertical">
                    <Form.Item label={t("auth.password")} required>
                        <div className="flex items-center gap-2">
                            <Form.Item name="password" noStyle rules={[{ required: true, min: 6, message: "密码至少 6 位" }]}>
                                <Input.Password autoComplete="new-password" />
                            </Form.Item>
                            <Button icon={<Wand2 className="size-3.5" />} onClick={() => resetForm.setFieldValue("password", generateStrongPassword())}>
                                随机密码
                            </Button>
                        </div>
                    </Form.Item>
                </Form>
            </Modal>

            {/* 删除用户确认弹窗 */}
            <Modal
                title={t("admin.users.deleteConfirmTitle")}
                open={Boolean(deleteTarget)}
                okText="确认永久删除"
                okButtonProps={{ danger: true, disabled: !deleteTarget || deleteConfirmInput !== deleteTarget.username }}
                cancelText="取消"
                onCancel={() => setDeleteTarget(null)}
                onOk={async () => {
                    if (!deleteTarget) return;
                    const res = await act(
                        () =>
                            serverFetch(`/api/admin/users/${deleteTarget.id}`, {
                                method: "DELETE",
                                body: JSON.stringify({ confirmUsername: deleteConfirmInput }),
                            }),
                        t("admin.users.deleted"),
                    );
                    if (res) {
                        setDeleteTarget(null);
                        setDeleteConfirmInput("");
                    }
                }}
            >
                <div className="space-y-3 pt-1">
                    <Typography.Text type="danger">{t("admin.users.deleteWarning")}</Typography.Text>
                    <Input
                        placeholder={`请输入 ${deleteTarget?.username || ""} 以确认删除`}
                        value={deleteConfirmInput}
                        onChange={(event) => setDeleteConfirmInput(event.target.value)}
                    />
                </div>
            </Modal>

            {/* 交付信息汇总弹窗（单个/批量通用） */}
            <Modal
                title={issuedModal?.title || "账号交付信息"}
                open={Boolean(issuedModal)}
                width={issuedModal && issuedModal.items.length > 1 ? 660 : 520}
                onCancel={() => setIssuedModal(null)}
                footer={
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button onClick={() => setIssuedModal(null)}>关闭</Button>
                        {issuedModal && issuedModal.items.length > 1 ? (
                            <Button
                                icon={<Download className="size-3.5" />}
                                onClick={() =>
                                    downloadCsv(`infinite-canvas-accounts-${dayjs().format("YYYYMMDD-HHmm")}.csv`, issuedModal.items, loginUrl)
                                }
                            >
                                导出 CSV 表格
                            </Button>
                        ) : null}
                        <Button
                            type="primary"
                            icon={<Copy className="size-3.5" />}
                            onClick={() => {
                                if (!issuedModal) return;
                                void copyText(formatDeliveryText(issuedModal.items), "已复制交付信息，可直接粘贴发送");
                            }}
                        >
                            一键复制交付信息
                        </Button>
                    </div>
                }
            >
                {issuedModal ? (
                    <div className="space-y-3 py-2">
                        {issuedModal.items.length > 1 ? (
                            <Table
                                rowKey="username"
                                size="small"
                                pagination={{ pageSize: 8, hideOnSinglePage: true }}
                                dataSource={issuedModal.items}
                                columns={[
                                    { title: "账号", dataIndex: "username", key: "username" },
                                    {
                                        title: "初始密码",
                                        dataIndex: "password",
                                        key: "password",
                                        render: (pwd: string) => <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{pwd}</code>,
                                    },
                                    { title: "备注", dataIndex: "note", key: "note", render: (v?: string) => v || "—" },
                                    { title: "有效期", dataIndex: "expiresAt", key: "expiresAt", render: (v?: string | null) => formatExpiryLabel(v) },
                                ]}
                            />
                        ) : (
                            <pre className="whitespace-pre-wrap rounded-xl border border-border bg-muted/40 p-3.5 text-xs leading-6 text-foreground">
                                {formatDeliveryText(issuedModal.items)}
                            </pre>
                        )}
                        <div className="text-xs text-muted-foreground">
                            请妥善保存初始密码，关闭窗口后密码不会再次明文展示（后续如需更换可使用「改密」重置）。
                        </div>
                    </div>
                ) : null}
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
    const [searchParams, setSearchParams] = useSearchParams();
    const tabParam = searchParams.get("tab") || "users";
    const validTabs = new Set(["users", "registration", "models", "usage", "ai-usage", "audit"]);
    const activeTab = validTabs.has(tabParam) ? tabParam : "users";
    const items = [
        { key: "users", label: t("admin.users.title"), children: <AdminUsersTab /> },
        { key: "registration", label: "注册与运营", children: <AdminRegistrationTab /> },
        { key: "models", label: "模型与渠道", children: <AdminModelConfigTab /> },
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
                <Tabs
                    activeKey={activeTab}
                    onChange={(key) => {
                        const next = new URLSearchParams(searchParams);
                        if (key === "users") next.delete("tab");
                        else next.set("tab", key);
                        setSearchParams(next, { replace: true });
                    }}
                    items={items}
                />
            </div>
        </main>
    );
}
