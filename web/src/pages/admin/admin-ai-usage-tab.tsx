import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import dayjs from "dayjs";
import {
    Alert,
    App,
    Button,
    Card,
    Drawer,
    Dropdown,
    Input,
    InputNumber,
    Modal,
    Progress,
    Radio,
    Segmented,
    Select,
    Space,
    Statistic,
    Table,
    Tag,
    Typography,
} from "antd";
import type { MenuProps } from "antd";
import type { ColumnsType } from "antd/es/table";
import { Coins, Download, Plus, RefreshCw, Save, SlidersHorizontal, Trash2 } from "lucide-react";

import { serverFetch, serverJsonInit } from "@/services/api/server-client";

type UsageRange = "today" | "7d" | "30d" | "all";
type PricingCurrency = "CNY" | "USD";
type PricingMode = "per_call" | "per_1m_tokens";

type ModelPriceEntry = {
    model: string;
    mode: PricingMode;
    perCall: number;
    inputPer1M: number;
    outputPer1M: number;
    note?: string;
};

type ModelPricingConfig = {
    currency: PricingCurrency;
    items: ModelPriceEntry[];
    updatedAt: string;
};

type KnownModelInfo = {
    model: string;
    channelName: string;
    capability: string;
};

type AiUsageDayRow = {
    dayKey: string;
    totalRequests: number;
    calls: number;
    successCalls: number;
    failedCalls: number;
    totalTokens: number;
    requestBytes: number;
    responseBytes: number;
    estimatedCost: number;
    pricedCalls: number;
    unpricedCalls: number;
};

type AiUsageModelRow = {
    rawModel: string;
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
    priced: boolean;
    estimatedCost: number;
    priceEntry: ModelPriceEntry | null;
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
    estimatedCost: number;
    pricedCalls: number;
    unpricedCalls: number;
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
    pricing: ModelPricingConfig;
    knownModels: KnownModelInfo[];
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
        estimatedCost: number;
        todayEstimatedCost: number;
        pricedCalls: number;
        unpricedCalls: number;
        pricingCoveragePct: number;
    };
    byDay: AiUsageDayRow[];
    byModel: AiUsageModelRow[];
    perUser: AiUsageUserRow[];
    byHost: AiUsageHostRow[];
};

type EditablePriceRow = {
    key: string;
    model: string;
    channelName: string;
    capability: string;
    mode: PricingMode;
    perCall: number;
    inputPer1M: number;
    outputPer1M: number;
    note: string;
    custom?: boolean;
};

const RANGE_LABELS: Record<UsageRange, string> = {
    today: "今日",
    "7d": "近7天",
    "30d": "近30天",
    all: "全部",
};

function currencySymbol(currency: PricingCurrency) {
    return currency === "USD" ? "$" : "¥";
}

function formatMoney(amount: number, currency: PricingCurrency) {
    const sym = currencySymbol(currency);
    if (!amount || amount <= 0) return `${sym}0.00`;
    if (amount < 0.01) return `${sym}${amount.toFixed(4)}`;
    if (amount < 1) return `${sym}${amount.toFixed(3)}`;
    return `${sym}${amount.toFixed(2)}`;
}

function formatPriceBadge(entry: ModelPriceEntry | null, currency: PricingCurrency) {
    if (!entry) return "";
    const sym = currencySymbol(currency);
    if (entry.mode === "per_call") return `${sym}${entry.perCall} / 次`;
    return `入 ${sym}${entry.inputPer1M} · 出 ${sym}${entry.outputPer1M} / 1M`;
}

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

function capabilityLabel(cap: string) {
    if (cap === "image") return "生图";
    if (cap === "video") return "视频";
    if (cap === "text") return "文本";
    if (cap === "audio") return "音频";
    return "其他";
}

function capabilityTag(cap: string) {
    if (cap === "image") return <Tag color="purple" className="m-0">生图</Tag>;
    if (cap === "video") return <Tag color="magenta" className="m-0">视频</Tag>;
    if (cap === "text") return <Tag color="blue" className="m-0">文本</Tag>;
    if (cap === "audio") return <Tag color="cyan" className="m-0">音频</Tag>;
    return <Tag className="m-0">其他</Tag>;
}

function escapeCsvCell(value: unknown) {
    const text = value === null || value === undefined ? "" : String(value);
    return `"${text.replace(/"/g, '""')}"`;
}

function triggerCsvDownload(filename: string, rows: Array<Array<unknown>>) {
    const csv = `\uFEFF${rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n")}`;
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

function buildEditablePriceRows(pricing: ModelPricingConfig, knownModels: KnownModelInfo[]): EditablePriceRow[] {
    const knownMap = new Map(knownModels.map((m) => [m.model, m]));
    const priceMap = new Map(pricing.items.map((item) => [item.model, item]));
    const order = Array.from(new Set([...pricing.items.map((i) => i.model), ...knownModels.map((m) => m.model)]));
    return order.map((model) => {
        const known = knownMap.get(model);
        const existing = priceMap.get(model);
        const cap = known?.capability || "";
        const defaultMode: PricingMode = cap === "text" ? "per_1m_tokens" : "per_call";
        return {
            key: `model:${model}`,
            model,
            channelName: known?.channelName || "",
            capability: cap,
            mode: existing?.mode || defaultMode,
            perCall: existing?.perCall ?? 0,
            inputPer1M: existing?.inputPer1M ?? 0,
            outputPer1M: existing?.outputPer1M ?? 0,
            note: existing?.note || "",
            custom: !known,
        };
    });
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

    // Model pricing drawer
    const [pricingOpen, setPricingOpen] = useState(false);
    const [pricingCurrency, setPricingCurrency] = useState<PricingCurrency>("CNY");
    const [priceRows, setPriceRows] = useState<EditablePriceRow[]>([]);
    const [savingPricing, setSavingPricing] = useState(false);

    const refresh = useCallback(
        async (targetRange: UsageRange) => {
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
        },
        [message],
    );

    useEffect(() => {
        void refresh(range);
    }, [range, refresh]);

    const currency: PricingCurrency = data?.pricing.currency || "CNY";

    const openPricingDrawer = () => {
        const pricing = data?.pricing || { currency: "CNY", items: [], updatedAt: "" };
        const known = data?.knownModels || [];
        setPricingCurrency(pricing.currency);
        setPriceRows(buildEditablePriceRows(pricing, known));
        setPricingOpen(true);
    };

    const updatePriceRow = (key: string, patch: Partial<EditablePriceRow>) => {
        setPriceRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    };

    const addCustomPriceRow = () => {
        setPriceRows((prev) => [
            {
                key: `custom:${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                model: "",
                channelName: "自定义",
                capability: "",
                mode: "per_call",
                perCall: 0,
                inputPer1M: 0,
                outputPer1M: 0,
                note: "",
                custom: true,
            },
            ...prev,
        ]);
    };

    const savePricing = async () => {
        setSavingPricing(true);
        try {
            const items: ModelPriceEntry[] = priceRows
                .map((row) => ({
                    model: row.model.trim(),
                    mode: row.mode,
                    perCall: Number(row.perCall || 0),
                    inputPer1M: Number(row.inputPer1M || 0),
                    outputPer1M: Number(row.outputPer1M || 0),
                    note: row.note.trim() || undefined,
                }))
                .filter((row) => row.model && (row.mode === "per_call" ? row.perCall > 0 : row.inputPer1M > 0 || row.outputPer1M > 0));

            await serverFetch("/api/admin/model-pricing", serverJsonInit("PUT", { currency: pricingCurrency, items }));
            message.success(`已保存 ${items.length} 个模型单价，看板费用已重新测算`);
            setPricingOpen(false);
            await refresh(range);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存单价失败");
        } finally {
            setSavingPricing(false);
        }
    };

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

    const exportCsv = (kind: "full" | "users" | "models" | "days") => {
        if (!data) {
            message.warning("统计数据尚未加载完成");
            return;
        }
        const stamp = dayjs().format("YYYYMMDD-HHmm");
        const rangeLabel = RANGE_LABELS[data.range];
        const sym = currencySymbol(currency);
        const disclaimer = `口径说明：费用为按管理后台配置单价测算的估算费用（币种：${currency} ${sym}），仅供参考，实际以各上游渠道实扣账单为准；仅计入成功生成/对话调用。`;

        const userHeader = [
            "用户名",
            "角色",
            "备注",
            `今日调用(${data.dayKey})`,
            "每日上限",
            "区间有效调用",
            "失败次数",
            "输入Token",
            "输出Token",
            "总Token",
            `区间估算费用(${currency})`,
            "已计价调用数",
            "未配单价调用数",
            "最常用模型",
        ];
        const userRows = data.perUser.map((u) => [
            u.username,
            u.role === "admin" ? "管理员" : "普通用户",
            u.note || "",
            u.todayCalls,
            u.role === "admin" ? "管理员不限" : u.effectiveDailyLimit > 0 ? u.effectiveDailyLimit : "不限",
            u.successCalls,
            u.failedRequests,
            u.promptTokens,
            u.completionTokens,
            u.totalTokens,
            u.estimatedCost.toFixed(4),
            u.pricedCalls,
            u.unpricedCalls,
            u.topModel || "",
        ]);

        const modelHeader = [
            "模型名称",
            "所属渠道",
            "能力类型",
            "计价模式与单价",
            "有效调用",
            "失败次数",
            "输入Token",
            "输出Token",
            "总Token",
            `估算费用(${currency})`,
            "发送流量",
            "接收流量",
        ];
        const modelRows = data.byModel.map((m) => [
            m.model,
            m.channelName || "",
            capabilityLabel(m.capability),
            m.priceEntry ? formatPriceBadge(m.priceEntry, currency) : "未配单价",
            m.successCalls,
            m.failedCalls,
            m.promptTokens,
            m.completionTokens,
            m.totalTokens,
            m.priced ? m.estimatedCost.toFixed(4) : "未配单价",
            formatBytes(m.requestBytes),
            formatBytes(m.responseBytes),
        ]);

        const dayHeader = ["日期(北京时间)", "有效调用", "失败次数", "总Token", `当日估算费用(${currency})`, "已计价调用数", "未配单价调用数", "发送流量", "接收流量"];
        const dayRows = data.byDay.map((d) => [
            d.dayKey,
            d.successCalls,
            d.failedCalls,
            d.totalTokens,
            d.estimatedCost.toFixed(4),
            d.pricedCalls,
            d.unpricedCalls,
            formatBytes(d.requestBytes),
            formatBytes(d.responseBytes),
        ]);

        if (kind === "users") {
            triggerCsvDownload(`infinite-canvas-ai-users-${data.range}-${stamp}.csv`, [[`按成员消耗与估算费用（${rangeLabel}）`], [disclaimer], [], userHeader, ...userRows]);
            message.success("已导出按成员消耗明细 CSV");
            return;
        }
        if (kind === "models") {
            triggerCsvDownload(`infinite-canvas-ai-models-${data.range}-${stamp}.csv`, [[`按模型消耗与估算费用（${rangeLabel}）`], [disclaimer], [], modelHeader, ...modelRows]);
            message.success("已导出按模型消耗明细 CSV");
            return;
        }
        if (kind === "days") {
            triggerCsvDownload(`infinite-canvas-ai-daily-${data.range}-${stamp}.csv`, [[`按日期消耗趋势（${rangeLabel}）`], [disclaimer], [], dayHeader, ...dayRows]);
            message.success("已导出按日期趋势明细 CSV");
            return;
        }

        const fullRows: Array<Array<unknown>> = [
            [`无限画布 AI 用量与估算费用汇总报表（时间范围：${rangeLabel}｜导出时间：${dayjs().format("YYYY-MM-DD HH:mm:ss")}）`],
            [disclaimer],
            [],
            ["总览指标", "今日有效调用", "今日估算费用", "区间有效调用", "区间失败次数", "区间总Token", `区间估算费用(${currency})`, "已配单价覆盖率", "活跃成员数"],
            [
                "汇总",
                data.summary.todayCalls,
                data.summary.todayEstimatedCost.toFixed(4),
                data.summary.successCalls,
                data.summary.failedCalls,
                data.summary.totalTokens,
                data.summary.estimatedCost.toFixed(4),
                `${data.summary.pricingCoveragePct}%`,
                data.summary.activeUsers,
            ],
            [],
            ["一、按成员消耗与估算费用"],
            userHeader,
            ...userRows,
            [],
            ["二、按模型消耗与估算费用"],
            modelHeader,
            ...modelRows,
            [],
            ["三、按日期统计趋势"],
            dayHeader,
            ...dayRows,
        ];
        triggerCsvDownload(`infinite-canvas-ai-report-${data.range}-${stamp}.csv`, fullRows);
        message.success("已导出完整汇总报表 CSV");
    };

    const exportMenuItems: MenuProps["items"] = [
        { key: "full", label: "导出完整汇总报表（含成员 + 模型 + 每日）", onClick: () => exportCsv("full") },
        { type: "divider" },
        { key: "users", label: "仅导出：按成员消耗明细 CSV", onClick: () => exportCsv("users") },
        { key: "models", label: "仅导出：按模型消耗明细 CSV", onClick: () => exportCsv("models") },
        { key: "days", label: "仅导出：按日期趋势明细 CSV", onClick: () => exportCsv("days") },
    ];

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
            width: 72,
            render: (cap: string) => capabilityTag(cap),
        },
        {
            title: "配置单价",
            key: "price",
            width: 165,
            render: (_, record) =>
                record.priceEntry ? (
                    <Tag color="geekblue" className="m-0 text-[11px]">
                        {formatPriceBadge(record.priceEntry, currency)}
                    </Tag>
                ) : (
                    <Button type="link" size="small" className="!px-0 text-xs" onClick={openPricingDrawer}>
                        未配单价 · 去设置
                    </Button>
                ),
        },
        {
            title: "有效调用",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 105,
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
            width: 155,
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
            title: "估算费用",
            dataIndex: "estimatedCost",
            key: "estimatedCost",
            width: 110,
            render: (val: number, record) =>
                record.priced ? (
                    <span className="font-semibold text-foreground">{formatMoney(val, currency)}</span>
                ) : (
                    <span className="text-xs text-muted-foreground">未配单价</span>
                ),
        },
        {
            title: "流量（发 / 收）",
            key: "bytes",
            width: 150,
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
            width: 165,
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
            width: 205,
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
                        <Progress percent={pct} showInfo={false} size="small" status={pct >= 100 ? "exception" : "active"} />
                    </div>
                );
            },
        },
        {
            title: "区间调用",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 105,
            render: (val: number, record) => (
                <span>
                    <span className="font-medium text-foreground">{formatNumber(val)}</span>
                    {record.failedRequests > 0 ? <span className="ml-1 text-xs text-red-500">({record.failedRequests} 失败)</span> : null}
                </span>
            ),
        },
        {
            title: "区间估算费用",
            dataIndex: "estimatedCost",
            key: "estimatedCost",
            width: 135,
            render: (val: number, record) => (
                <div>
                    <div className="font-semibold text-foreground">{record.pricedCalls > 0 ? formatMoney(val, currency) : "—"}</div>
                    {record.unpricedCalls > 0 ? (
                        <div className="text-[11px] text-muted-foreground">另有 {record.unpricedCalls} 次未配单价</div>
                    ) : null}
                </div>
            ),
        },
        {
            title: "总 Token",
            dataIndex: "totalTokens",
            key: "totalTokens",
            width: 100,
            render: (val: number) => (val > 0 ? formatNumber(val) : "—"),
        },
        {
            title: "最常用模型",
            dataIndex: "topModel",
            key: "topModel",
            width: 165,
            render: (val: string) => (val ? <Tag className="m-0">{val}</Tag> : <span className="text-xs text-muted-foreground">—</span>),
        },
        {
            title: "操作",
            key: "actions",
            width: 85,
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
        { title: "日期（北京时间）", dataIndex: "dayKey", key: "dayKey", width: 135 },
        {
            title: "有效调用次数",
            dataIndex: "successCalls",
            key: "successCalls",
            width: 220,
            render: (val: number, record) => {
                const pct = Math.round((record.calls / maxDayCalls) * 100);
                return (
                    <div className="flex items-center gap-3">
                        <span className="w-12 shrink-0 font-medium text-foreground">{formatNumber(val)}</span>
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
            width: 88,
            render: (val: number) => (val > 0 ? <span className="text-red-500">{val}</span> : "0"),
        },
        {
            title: "当日估算费用",
            dataIndex: "estimatedCost",
            key: "estimatedCost",
            width: 130,
            render: (val: number, record) => (
                <div>
                    <div className="font-semibold text-foreground">{record.pricedCalls > 0 ? formatMoney(val, currency) : "—"}</div>
                    {record.unpricedCalls > 0 ? <div className="text-[11px] text-muted-foreground">{record.unpricedCalls} 次未配单价</div> : null}
                </div>
            ),
        },
        {
            title: "总 Token",
            dataIndex: "totalTokens",
            key: "totalTokens",
            width: 110,
            render: (val: number) => (val > 0 ? formatNumber(val) : "—"),
        },
        {
            title: "流量（发 / 收）",
            key: "bytes",
            width: 160,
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

    const pricedModelCount = data?.pricing.items.length || 0;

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
                <Space size={8} wrap>
                    <Button size="small" icon={<Coins className="size-3.5" />} onClick={openPricingDrawer}>
                        配置模型单价{pricedModelCount > 0 ? ` (${pricedModelCount})` : ""}
                    </Button>
                    <Dropdown trigger={["click"]} menu={{ items: exportMenuItems }}>
                        <Button size="small" icon={<Download className="size-3.5" />}>
                            导出 CSV
                        </Button>
                    </Dropdown>
                    <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void refresh(range)}>
                        刷新统计
                    </Button>
                </Space>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <Card size="small" className="rounded-2xl">
                    <Statistic title="今日有效调用" value={data?.summary.todayCalls ?? 0} suffix="次" />
                    <div className="mt-1 text-[11px] text-muted-foreground">
                        今日估算：{formatMoney(data?.summary.todayEstimatedCost ?? 0, currency)}
                    </div>
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="区间有效调用" value={data?.summary.successCalls ?? 0} suffix="次" />
                    <div className="mt-1 text-[11px] text-muted-foreground">
                        失败 {data?.summary.failedCalls ?? 0} 次
                    </div>
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic
                        title={`区间估算费用（${currency}）`}
                        value={formatMoney(data?.summary.estimatedCost ?? 0, currency)}
                    />
                    <div className="mt-1 text-[11px] text-muted-foreground">
                        {pricedModelCount > 0
                            ? `已配单价覆盖 ${data?.summary.pricingCoveragePct ?? 0}% 调用`
                            : "暂未配置模型单价"}
                    </div>
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="区间总 Token" value={data?.summary.totalTokens ?? 0} />
                    <div className="mt-1 text-[11px] text-muted-foreground">
                        入 {formatNumber(data?.summary.promptTokens ?? 0)} / 出 {formatNumber(data?.summary.completionTokens ?? 0)}
                    </div>
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="活跃成员" value={data?.summary.activeUsers ?? 0} suffix="人" />
                    <div className="mt-1 text-[11px] text-muted-foreground">按后台单价测算，仅供参考</div>
                </Card>
            </div>

            <Card
                size="small"
                title="按模型消耗排行与估算费用"
                extra={
                    <Button size="small" type="link" icon={<Coins className="size-3.5" />} onClick={openPricingDrawer}>
                        管理模型单价
                    </Button>
                }
            >
                <Table
                    rowKey="model"
                    columns={modelColumns}
                    dataSource={data?.byModel || []}
                    loading={loading}
                    pagination={{ pageSize: 15, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 880 }}
                />
            </Card>

            <Card size="small" title="按成员消耗、估算费用与今日额度进度">
                <Table
                    rowKey="id"
                    columns={perUserColumns}
                    dataSource={data?.perUser || []}
                    loading={loading}
                    pagination={{ pageSize: 20, hideOnSinglePage: true }}
                    size="small"
                    scroll={{ x: 960 }}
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
                    scroll={{ x: 780 }}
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

            {/* 调整单个成员每日限额弹窗 */}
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

            {/* 模型单价配置抽屉 */}
            <Drawer
                title="配置模型单价（估算费用测算）"
                open={pricingOpen}
                width={760}
                onClose={() => setPricingOpen(false)}
                extra={
                    <Space>
                        <Button onClick={() => setPricingOpen(false)}>取消</Button>
                        <Button type="primary" icon={<Save className="size-3.5" />} loading={savingPricing} onClick={() => void savePricing()}>
                            保存并重新测算
                        </Button>
                    </Space>
                }
            >
                <div className="space-y-4">
                    <Alert
                        type="info"
                        showIcon
                        message="估算费用口径说明"
                        description="这里填写的单价用于后台成本测算与 CSV 对账导出（仅供参考，实际扣费以各渠道账单为准）。生图/视频通常选「按次计费」，文本/多模态选「按每百万 Token 计费」；单价为 0 或留空的行不会参与计价。"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3">
                        <div className="flex items-center gap-3">
                            <span className="text-xs font-medium text-foreground">统一展示币种</span>
                            <Segmented
                                size="small"
                                value={pricingCurrency}
                                onChange={(val) => setPricingCurrency(val as PricingCurrency)}
                                options={[
                                    { label: "人民币 (¥ CNY)", value: "CNY" },
                                    { label: "美元 ($ USD)", value: "USD" },
                                ]}
                            />
                        </div>
                        <Button size="small" icon={<Plus className="size-3.5" />} onClick={addCustomPriceRow}>
                            手动添加模型
                        </Button>
                    </div>

                    <div className="space-y-2.5">
                        {priceRows.length ? (
                            priceRows.map((row) => (
                                <div key={row.key} className="rounded-xl border border-border bg-card p-3.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex min-w-0 flex-1 items-center gap-2">
                                            {row.custom ? (
                                                <Input
                                                    size="small"
                                                    value={row.model}
                                                    onChange={(e) => updatePriceRow(row.key, { model: e.target.value })}
                                                    placeholder="输入精确模型名称，如 gpt-image-2"
                                                    className="max-w-64"
                                                />
                                            ) : (
                                                <>
                                                    <span className="truncate text-sm font-semibold text-foreground">{row.model}</span>
                                                    {row.capability ? capabilityTag(row.capability) : null}
                                                    {row.channelName ? (
                                                        <span className="truncate text-xs text-muted-foreground">{row.channelName}</span>
                                                    ) : null}
                                                </>
                                            )}
                                        </div>
                                        <Space size={6}>
                                            <Select
                                                size="small"
                                                value={row.mode}
                                                style={{ width: 145 }}
                                                onChange={(val) => updatePriceRow(row.key, { mode: val })}
                                                options={[
                                                    { label: "按次计费", value: "per_call" },
                                                    { label: "按百万 Token", value: "per_1m_tokens" },
                                                ]}
                                            />
                                            {row.custom ? (
                                                <Button
                                                    size="small"
                                                    danger
                                                    type="text"
                                                    icon={<Trash2 className="size-3.5" />}
                                                    onClick={() => setPriceRows((prev) => prev.filter((item) => item.key !== row.key))}
                                                />
                                            ) : null}
                                        </Space>
                                    </div>

                                    <div className="mt-3 flex flex-wrap items-center gap-3">
                                        {row.mode === "per_call" ? (
                                            <div className="flex items-center gap-2">
                                                <span className="text-xs text-muted-foreground">单次价格</span>
                                                <InputNumber
                                                    size="small"
                                                    min={0}
                                                    step={0.01}
                                                    precision={4}
                                                    value={row.perCall}
                                                    onChange={(val) => updatePriceRow(row.key, { perCall: Number(val || 0) })}
                                                    addonBefore={currencySymbol(pricingCurrency)}
                                                    addonAfter="/ 次"
                                                    style={{ width: 175 }}
                                                />
                                            </div>
                                        ) : (
                                            <>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-xs text-muted-foreground">输入</span>
                                                    <InputNumber
                                                        size="small"
                                                        min={0}
                                                        step={0.1}
                                                        precision={4}
                                                        value={row.inputPer1M}
                                                        onChange={(val) => updatePriceRow(row.key, { inputPer1M: Number(val || 0) })}
                                                        addonBefore={currencySymbol(pricingCurrency)}
                                                        addonAfter="/ 1M"
                                                        style={{ width: 175 }}
                                                    />
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-xs text-muted-foreground">输出</span>
                                                    <InputNumber
                                                        size="small"
                                                        min={0}
                                                        step={0.1}
                                                        precision={4}
                                                        value={row.outputPer1M}
                                                        onChange={(val) => updatePriceRow(row.key, { outputPer1M: Number(val || 0) })}
                                                        addonBefore={currencySymbol(pricingCurrency)}
                                                        addonAfter="/ 1M"
                                                        style={{ width: 175 }}
                                                    />
                                                </div>
                                            </>
                                        )}
                                        <Input
                                            size="small"
                                            value={row.note}
                                            onChange={(e) => updatePriceRow(row.key, { note: e.target.value })}
                                            placeholder="备注（可选，如中转站折后价）"
                                            className="min-w-40 flex-1"
                                        />
                                    </div>
                                </div>
                            ))
                        ) : (
                            <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                                尚未检测到模型，可先在「模型与渠道」中配置模型，或点击上方「手动添加模型」
                            </div>
                        )}
                    </div>
                </div>
            </Drawer>
        </div>
    );
}
