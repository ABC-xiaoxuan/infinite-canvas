import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { App, Button, Card, InputNumber, Modal, Progress, Radio, Segmented, Space, Statistic, Table, Tag, Typography } from "antd";
import type { ColumnsType } from "antd/es/table";
import { RefreshCw, Save, SlidersHorizontal } from "lucide-react";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";

type UsageRange = "today" | "7d" | "30d" | "all";

type AiUsageDayRow = {
    dayKey: string;
    totalRequests: number;
    calls: number;
    successCalls: number;
    failedCalls: number;
    totalTokens: number;
    requestBytes: number;
    responseBytes: number;
};

type AiUsageModelRow = {
    model: string;
    channelName: string;
    capability: string;
    calls: number;
    successCalls: number;
    failedCalls: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    requestBytes: number;
    responseBytes: number;
};

type AiUsageUserRow = {
    id: string;
    username: string;
    role: string;
    note: string;
    dailyAiLimit: number | null;
    effectiveDailyLimit: number;
    limitSource: "admin" | "user" | "global" | "none";
    todayCalls: number;
    requests: number;
    calls: number;
    successCalls: number;
    failedRequests: number;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    requestBytes: number;
    responseBytes: number;
    topModel: string;
};

type AiUsageHostRow = {
    host: string;
    requests: number;
    calls: number;
    totalTokens: number;
    requestBytes: number;
    responseBytes: number;
};

type AiUsageResponse = {
    range: UsageRange;
    dayKey: string;
    globalDailyLimit: number;
    summary: {
        totalRequests: number;
        billableCalls: number;
        successCalls: number;
        failedCalls: number;
        todayCalls: number;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestBytes: number;
        responseBytes: number;
        activeUsers: number;
    };
    byDay: AiUsageDayRow[];
    byModel: AiUsageModelRow[];
    perUser: AiUsageUserRow[];
    byHost: AiUsageHostRow[];
};

function formatBytes(bytes: number) {
    if (!bytes) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatNumber(n: number) {
    if (!n) return "0";
    return n.toLocaleString("zh-CN");
}

function capabilityTag(cap: string) {
    if (cap === "image") return <Tag color="purple" className="m-0">生图</Tag>;
    if (cap === "video") return <Tag color="magenta" className="m-0">视频</Tag>;
    if (cap === "text") return <Tag color="blue" className="m-0">文本</Tag>;
    if (cap === "audio") return <Tag color="cyan" className="m-0">音频</Tag>;
    return <Tag className="m-0">其他</Tag>;
}

export function AdminAiUsageTab() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [range, setRange] = useState<UsageRange>("7d");
    const [data, setData] = useState<AiUsageResponse | null>(null);
    const [loading, setLoading] = useState(false);
    const [globalLimitInput, setGlobalLimitInput] = useState<number>(0);
    const [savingGlobalLimit, setSavingGlobalLimit] = useState(false);

    // Quick per-user limit modal
    const [limitTarget, setLimitTarget] = useState<AiUsageUserRow | null>(null);
    const [limitMode, setLimitMode] = useState<"global" | "custom" | "unlimited">("global");
    const [limitCustomValue, setLimitCustomValue] = useState<number>(50);
    const [savingUserLimit, setSavingUserLimit] = useState(false);

    const refresh = useCallback(async (targetRange: UsageRange) => {
        setLoading(true);
        try {
            const res = await serverFetch<AiUsageResponse>(`/api/admin/ai-usage?range=${targetRange}`);
            setData(res);
            setGlobalLimitInput(res.globalDailyLimit);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载 AI 用量统计失败");
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void refresh(range);
    }, [range, refresh]);

    const saveGlobalLimit = async (nextVal?: number) => {
        const value = Math.max(0, Math.floor(nextVal ?? globalLimitInput ?? 0));
        setSavingGlobalLimit(true);
        try {
            await serverFetch("/api/admin/ai-limit", serverJsonInit("PUT", { dailyLimit: value }));
            setGlobalLimitInput(value);
            message.success(value > 0 ? `已将全员默认每日限额设为 ${value} 次/天` : "已关闭全局每日调用限制");
            await refresh(range);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSavingGlobalLimit(false);
        }
    };

    const openUserLimitModal = (record: AiUsageUserRow) => {
        setLimitTarget(record);
        if (record.dailyAiLimit === null) {
            setLimitMode("global");
            setLimitCustomValue(data?.globalDailyLimit || 50);
        } else if (record.dailyAiLimit === 0) {
            setLimitMode("unlimited");
            setLimitCustomValue(50);
        } else {
            setLimitMode("custom");
            setLimitCustomValue(record.dailyAiLimit);
        }
    };

    const saveUserLimit = async () => {
        if (!limitTarget) return;
        const dailyAiLimit = limitMode === "global" ? null : limitMode === "unlimited" ? 0 : Math.max(1, Math.floor(limitCustomValue || 1));
        setSavingUserLimit(true);
        try {
            await serverFetch(`/api/admin/users/${limitTarget.id}`, serverJsonInit("PATCH", { dailyAiLimit }));
            message.success(`已更新「${limitTarget.username}」的每日调用限额`);
            setLimitTarget(null);
            await refresh(range);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSavingUserLimit(false);
        }
    };

    const maxDayCalls = useMemo(() => {
        if (!data?.byDay.length) return 1;
        return Math.max(1, ...data.byDay.map((d) => d.calls));
    }, [data?.byDay]);

    const modelColumns: ColumnsType<AiUsageModelRow> = [
        {
            title: "模型名称",
            dataIndex: "model",
            key: "model",
            render: (model: string, record) => (
                <div className="min-w-0">
                    <div className="font-medium text-foreground">{model}</div>
                    {record.channelName ? <div className="text-[11px] text-muted-foreground">{record.channelName}</div> : null}
                </div>
            ),
        },
        {
            title: "类型",
            dataIndex: "capability",
            key: "capability",
            width: 82,
            render: (cap: string) => capabilityTag(cap),
        },
        {
            title: "有效调用",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 110,
            render: (val: number, record) => (
                <span>
                    <span className="font-medium text-foreground">{formatNumber(val)}</span>
                    {record.failedCalls > 0 ? <span className="ml-1 text-xs text-red-500">({record.failedCalls} 失败)</span> : null}
                </span>
            ),
        },
        {
            title: "输入 / 输出 Token",
            key: "ioTokens",
            width: 170,
            render: (_, record) =>
                record.totalTokens > 0 ? (
                    <span className="text-xs text-muted-foreground">
                        {formatNumber(record.promptTokens)} / {formatNumber(record.completionTokens)}
                    </span>
                ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                ),
        },
        {
            title: "总 Token",
            dataIndex: "totalTokens",
            key: "totalTokens",
            width: 110,
            render: (val: number) => (val > 0 ? <span className="font-medium">{formatNumber(val)}</span> : <span className="text-muted-foreground">—</span>),
        },
        {
            title: "流量（发 / 收）",
            key: "bytes",
            width: 165,
            render: (_, record) => (
                <span className="text-xs text-muted-foreground">
                    {formatBytes(record.requestBytes)} / {formatBytes(record.responseBytes)}
                </span>
            ),
        },
    ];

    const perUserColumns: ColumnsType<AiUsageUserRow> = [
        {
            title: "成员",
            dataIndex: "username",
            key: "username",
            width: 170,
            render: (username: string, record) => (
                <div>
                    <div className="flex items-center gap-1.5">
                        <span className="font-medium text-foreground">{username}</span>
                        {record.role === "admin" ? <Tag color="gold" className="m-0 text-[11px]">管理员</Tag> : null}
                    </div>
                    {record.note ? <div className="truncate text-[11px] text-muted-foreground">{record.note}</div> : null}
                </div>
            ),
        },
        {
            title: `今日限额 (${data?.dayKey || "今日"})`,
            key: "todayQuota",
            width: 220,
            render: (_, record) => {
                if (record.role === "admin") {
                    return (
                        <div className="text-xs text-muted-foreground">
                            今日已用 <span className="font-medium text-foreground">{record.todayCalls}</span> 次 · 管理员不限
                        </div>
                    );
                }
                if (!record.effectiveDailyLimit) {
                    return (
                        <div className="text-xs text-muted-foreground">
                            今日已用 <span className="font-medium text-foreground">{record.todayCalls}</span> 次 ·{" "}
                            <Tag className="m-0 text-[11px]">{record.limitSource === "user" ? "专属不限" : "不限额"}</Tag>
                        </div>
                    );
                }
                const pct = Math.min(100, Math.round((record.todayCalls / record.effectiveDailyLimit) * 100));
                return (
                    <div className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-foreground">
                                {record.todayCalls} / {record.effectiveDailyLimit} 次
                            </span>
                            <Tag color={record.limitSource === "user" ? "blue" : "default"} className="m-0 text-[10px]">
                                {record.limitSource === "user" ? "专属" : "全局"}
                            </Tag>
                        </div>
                        <Progress
                            percent={pct}
                            showInfo={false}
                            size="small"
                            status={pct >= 100 ? "exception" : "active"}
                        />
                    </div>
                );
            },
        },
        {
            title: "区间调用",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 110,
            render: (val: number, record) => (
                <span>
                    <span className="font-medium text-foreground">{formatNumber(val)}</span>
                    {record.failedRequests > 0 ? <span className="ml-1 text-xs text-red-500">({record.failedRequests} 失败)</span> : null}
                </span>
            ),
        },
        {
            title: "总 Token",
            dataIndex: "totalTokens",
            key: "totalTokens",
            width: 105,
            render: (val: number) => (val > 0 ? formatNumber(val) : "—"),
        },
        {
            title: "最常用模型",
            dataIndex: "topModel",
            key: "topModel",
            width: 180,
            render: (val: string) => (val ? <Tag className="m-0">{val}</Tag> : <span className="text-xs text-muted-foreground">—</span>),
        },
        {
            title: "操作",
            key: "actions",
            width: 90,
            render: (_, record) =>
                record.role === "admin" ? (
                    <span className="text-xs text-muted-foreground">—</span>
                ) : (
                    <Button size="small" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => openUserLimitModal(record)}>
                        调额
                    </Button>
                ),
        },
    ];

    const dayColumns: ColumnsType<AiUsageDayRow> = [
        { title: "日期（北京时间）", dataIndex: "dayKey", key: "dayKey", width: 140 },
        {
            title: "有效调用次数",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 240,
            render: (val: number, record) => {
                const pct = Math.round((record.calls / maxDayCalls) * 100);
                return (
                    <div className="flex items-center gap-3">
                        <span className="w-14 shrink-0 font-medium text-foreground">{formatNumber(val)}</span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary/80" style={{ width: `${pct}%` }} />
                        </div>
                    </div>
                );
            },
        },
        {
            title: "失败次数",
            dataIndex: "failedCalls",
            key: "failedCalls",
            width: 95,
            render: (val: number) => (val > 0 ? <span className="text-red-500">{val}</span> : "0"),
        },
        {
            title: "总 Token",
            dataIndex: "totalTokens",
            key: "totalTokens",
            width: 120,
            render: (val: number) => (val > 0 ? formatNumber(val) : "—"),
        },
        {
            title: "流量（发 / 收）",
            key: "bytes",
            width: 170,
            render: (_, record) => (
                <span className="text-xs text-muted-foreground">
                    {formatBytes(record.requestBytes)} / {formatBytes(record.responseBytes)}
                </span>
            ),
        },
    ];

    const byHostColumns: ColumnsType<AiUsageHostRow> = [
        { title: t("admin.ai.host"), dataIndex: "host", key: "host" },
        { title: "有效调用", dataIndex: "calls", key: "calls", width: 100, render: (v: number) => formatNumber(v) },
        { title: "总请求", dataIndex: "requests", key: "requests", width: 100, render: (v: number) => formatNumber(v) },
        { title: "总 Token", dataIndex: "totalTokens", key: "totalTokens", width: 110, render: (v: number) => (v > 0 ? formatNumber(v) : "—") },
        { title: t("admin.ai.sent"), dataIndex: "requestBytes", key: "requestBytes", width: 110, render: (value: number) => formatBytes(value) },
        { title: t("admin.ai.received"), dataIndex: "responseBytes", key: "responseBytes", width: 110, render: (value: number) => formatBytes(value) },
    ];

    return (
        <div className="flex flex-col gap-4">
            <Card size="small" title="全员默认每日调用限额">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <Space wrap>
                        <InputNumber
                            min={0}
                            max={1000000}
                            value={globalLimitInput}
                            onChange={(v) => setGlobalLimitInput(Number(v ?? 0))}
                            addonAfter="次 / 天"
                            style={{ width: 170 }}
                        />
                        <Button type="primary" icon={<Save className="size-3.5" />} loading={savingGlobalLimit} onClick={() => void saveGlobalLimit()}>
                            保存全局限额
                        </Button>
                        <Space size={6} wrap>
                            {[0, 30, 50, 100, 200].map((preset) => (
                                <Button
                                    key={preset}
                                    size="small"
                                    type={globalLimitInput === preset ? "primary" : "default"}
                                    ghost={globalLimitInput === preset}
                                    onClick={() => void saveGlobalLimit(preset)}
                                >
                                    {preset === 0 ? "不限制" : `${preset} 次`}
                                </Button>
                            ))}
                        </Space>
                    </Space>
                    <Typography.Text type="secondary" className="text-xs">
                        按北京时间每日 00:00 清零；仅计入生图/视频/对话等成功生成调用，管理员不受限；个别成员可在下方单独调额。
                    </Typography.Text>
                </div>
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-2">
                <Segmented
                    value={range}
                    onChange={(val) => setRange(val as UsageRange)}
                    options={[
                        { label: "今日", value: "today" },
                        { label: "近 7 天", value: "7d" },
                        { label: "近 30 天", value: "30d" },
                        { label: "全部", value: "all" },
                    ]}
                />
                <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void refresh(range)}>
                    刷新统计
                </Button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <Card size="small" className="rounded-2xl">
                    <Statistic title="今日有效调用" value={data?.summary.todayCalls ?? 0} suffix="次" />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="区间有效调用" value={data?.summary.successCalls ?? 0} suffix="次" />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="失败次数" value={data?.summary.failedCalls ?? 0} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="区间总 Token" value={data?.summary.totalTokens ?? 0} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="活跃成员" value={data?.summary.activeUsers ?? 0} suffix="人" />
                </Card>
            </div>

            <Card size="small" title="按模型消耗排行">
                <Table
                    rowKey="model"
                    columns={modelColumns}
                    dataSource={data?.byModel || []}
                    loading={loading}
                    pagination={{ pageSize: 15, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 760 }}
                />
            </Card>

            <Card size="small" title="按成员消耗与今日额度进度">
                <Table
                    rowKey="id"
                    columns={perUserColumns}
                    dataSource={data?.perUser || []}
                    loading={loading}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 860 }}
                />
            </Card>

            <Card size="small" title="按日期统计趋势">
                <Table
                    rowKey="dayKey"
                    columns={dayColumns}
                    dataSource={data?.byDay || []}
                    loading={loading}
                    pagination={{ pageSize: 14, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 680 }}
                />
            </Card>

            <Card size="small" title={t("admin.ai.byHost")}>
                <Table
                    rowKey="host"
                    columns={byHostColumns}
                    dataSource={data?.byHost || []}
                    loading={loading}
                    pagination={false}
                    size="small"
                    scroll={{ x: 680 }}
                />
            </Card>

            <Modal
                title={`调整每日调用限额 - ${limitTarget?.username || ""}`}
                open={Boolean(limitTarget)}
                confirmLoading={savingUserLimit}
                okText="保存额度"
                cancelText="取消"
                onCancel={() => setLimitTarget(null)}
                onOk={() => void saveUserLimit()}
            >
                <div className="space-y-4 pt-2">
                    <Radio.Group value={limitMode} onChange={(e) => setLimitMode(e.target.value)} className="flex flex-col gap-2.5">
                        <Radio value="global">
                            跟随全局默认（当前全局：{data?.globalDailyLimit ? `${data.globalDailyLimit} 次/天` : "不限制"}）
                        </Radio>
                        <Radio value="custom">单独设置该账号每日上限</Radio>
                        <Radio value="unlimited">该账号不限制每日调用次数</Radio>
                    </Radio.Group>
                    {limitMode === "custom" ? (
                        <div className="pl-6">
                            <InputNumber
                                min={1}
                                max={1000000}
                                value={limitCustomValue}
                                onChange={(v) => setLimitCustomValue(Number(v || 1))}
                                addonAfter="次 / 天"
                                style={{ width: 180 }}
                            />
                        </div>
                    ) : null}
                </div>
            </Modal>
        </div>
    );
}
