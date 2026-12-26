import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, App, Button, Card, Empty, Form, Popconfirm, Space, Statistic, Tag } from "antd";
import { CheckCircle2, Cpu, KeyRound, Pencil, Plus, RefreshCw, Save, Trash2 } from "lucide-react";

import { ChannelEditorDrawer } from "@/components/layout/channel-editor-drawer";
import { ModelPicker } from "@/components/model-picker";
import { serverFetch, serverJsonInit } from "@/services/api/server-client";
import {
    createModelChannel,
    defaultConfig,
    modelOptionsFromChannels,
    normalizeModelOptionValue,
    selectableModelsByCapability,
    syncConfigFromServer,
    type AiConfig,
    type ApiCallFormat,
    type ModelCapability,
    type ModelChannel,
} from "@/stores/use-config-store";

type GlobalModelConfigPayload = {
    channels: ModelChannel[];
    imageModel: string;
    videoModel: string;
    textModel: string;
    audioModel: string;
    updatedAt?: string;
};

type ModelGroup = {
    capability: ModelCapability;
    modelKey: "imageModel" | "videoModel" | "textModel" | "audioModel";
    label: string;
};

const MODEL_GROUPS: ModelGroup[] = [
    { capability: "image", modelKey: "imageModel", label: "默认生图模型" },
    { capability: "video", modelKey: "videoModel", label: "默认视频模型" },
    { capability: "text", modelKey: "textModel", label: "默认文本 / 多模态模型" },
    { capability: "audio", modelKey: "audioModel", label: "默认音频模型" },
];

function apiFormatLabel(apiFormat: ApiCallFormat) {
    return apiFormat === "gemini" ? "Gemini" : "OpenAI";
}

function buildPreviewAiConfig(draft: GlobalModelConfigPayload): AiConfig {
    const models = modelOptionsFromChannels(draft.channels);
    const first = draft.channels[0];
    return {
        ...defaultConfig,
        channelMode: "local",
        channels: draft.channels,
        models,
        baseUrl: first?.baseUrl || "",
        apiKey: first?.apiKey || "",
        apiFormat: first?.apiFormat || "openai",
        model: draft.imageModel || draft.textModel || models[0] || "",
        imageModel: draft.imageModel,
        videoModel: draft.videoModel,
        textModel: draft.textModel,
        audioModel: draft.audioModel,
    };
}

function normalizeDraftDefaults(draft: GlobalModelConfigPayload): GlobalModelConfigPayload {
    const preview = buildPreviewAiConfig(draft);
    const pick = (capability: ModelCapability, current: string) => {
        const options = selectableModelsByCapability(preview, capability);
        const normalized = normalizeModelOptionValue(current, draft.channels);
        return options.includes(normalized) ? normalized : options[0] || "";
    };
    return {
        ...draft,
        imageModel: pick("image", draft.imageModel),
        videoModel: pick("video", draft.videoModel),
        textModel: pick("text", draft.textModel),
        audioModel: pick("audio", draft.audioModel),
    };
}

export function AdminModelConfigTab() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [initialized, setInitialized] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [editingChannelId, setEditingChannelId] = useState("");
    const [draft, setDraft] = useState<GlobalModelConfigPayload>({
        channels: [],
        imageModel: "",
        videoModel: "",
        textModel: "",
        audioModel: "",
    });

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await serverFetch<{ config: GlobalModelConfigPayload | null; initialized: boolean }>("/api/admin/model-config");
            setInitialized(Boolean(res.initialized));
            if (res.config) {
                setDraft(
                    normalizeDraftDefaults({
                        channels: Array.isArray(res.config.channels) ? res.config.channels : [],
                        imageModel: res.config.imageModel || "",
                        videoModel: res.config.videoModel || "",
                        textModel: res.config.textModel || "",
                        audioModel: res.config.audioModel || "",
                        updatedAt: res.config.updatedAt,
                    }),
                );
            } else {
                setDraft({ channels: [], imageModel: "", videoModel: "", textModel: "", audioModel: "" });
            }
            setDirty(false);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "加载全局模型配置失败");
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void load();
    }, [load]);

    const previewConfig = useMemo(() => buildPreviewAiConfig(draft), [draft]);
    const editingChannel = useMemo(() => draft.channels.find((ch) => ch.id === editingChannelId) || null, [draft.channels, editingChannelId]);

    const stats = useMemo(() => {
        const channelCount = draft.channels.length;
        const readyChannels = draft.channels.filter((ch) => ch.baseUrl.trim() && ch.apiKey.trim()).length;
        const modelCount = draft.channels.reduce((sum, ch) => sum + ch.models.length, 0);
        return { channelCount, readyChannels, modelCount };
    }, [draft.channels]);

    const updateChannels = (channels: ModelChannel[]) => {
        setDraft((prev) => normalizeDraftDefaults({ ...prev, channels }));
        setDirty(true);
    };

    const handleAddChannel = () => {
        const channel = createModelChannel({ name: t("config.channels.numberedName", { count: draft.channels.length + 1 }) });
        updateChannels([...draft.channels, channel]);
        setEditingChannelId(channel.id);
    };

    const handleSaveChannel = (channel: ModelChannel) => {
        updateChannels(draft.channels.map((item) => (item.id === channel.id ? channel : item)));
    };

    const handleDeleteChannel = (id: string) => {
        updateChannels(draft.channels.filter((item) => item.id !== id));
    };

    const handleSaveGlobal = async () => {
        setSaving(true);
        try {
            const res = await serverFetch<{ config: GlobalModelConfigPayload; initialized: boolean }>(
                "/api/admin/model-config",
                serverJsonInit("PUT", { config: draft }),
            );
            setDraft(normalizeDraftDefaults(res.config));
            setInitialized(true);
            setDirty(false);
            await syncConfigFromServer();
            message.success("全局模型与渠道配置已保存，所有前台成员刷新或登录后即刻生效");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <Alert
                type={initialized ? "success" : "info"}
                showIcon
                icon={initialized ? <CheckCircle2 className="size-4" /> : <Cpu className="size-4" />}
                message={initialized ? "全员免配置模式已生效" : "首次启用全员共享模型配置"}
                description={
                    initialized
                        ? "这里配置的接口渠道、密钥与默认模型将自动下发给所有已登录的前台成员使用；真实 API Key 仅保存在服务器代理层，普通成员浏览器无法查看或导出。"
                        : draft.channels.length
                          ? "已自动载入当前管理员已配置好的渠道作为初始草稿。点击右侧「保存并全员生效」即可锁定为全局共享配置。"
                          : "请先新增至少一个模型渠道并拉取模型，保存后所有前台成员登录即可直接使用，无需个人配置密钥。"
                }
                action={
                    <Space>
                        <Button size="small" icon={<RefreshCw className="size-3.5" />} loading={loading} onClick={() => void load()}>
                            刷新
                        </Button>
                        <Button
                            size="small"
                            type="primary"
                            icon={<Save className="size-3.5" />}
                            loading={saving}
                            onClick={() => void handleSaveGlobal()}
                        >
                            {dirty || !initialized ? "保存并全员生效" : "已同步保存"}
                        </Button>
                    </Space>
                }
            />

            <div className="grid grid-cols-3 gap-3">
                <Card size="small" className="rounded-2xl">
                    <Statistic title="已配置渠道" value={stats.channelCount} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="可用渠道（含密钥）" value={stats.readyChannels} />
                </Card>
                <Card size="small" className="rounded-2xl">
                    <Statistic title="开放模型总数" value={stats.modelCount} />
                </Card>
            </div>

            <Card
                size="small"
                title="共享模型渠道"
                loading={loading}
                extra={
                    <Space size={8}>
                        <Button size="small" icon={<Plus className="size-3.5" />} onClick={handleAddChannel}>
                            新增渠道
                        </Button>
                        <Button size="small" type="primary" icon={<Save className="size-3.5" />} loading={saving} onClick={() => void handleSaveGlobal()}>
                            保存并全员生效
                        </Button>
                    </Space>
                }
            >
                {draft.channels.length ? (
                    <div className="space-y-2.5">
                        {draft.channels.map((channel) => {
                            const hasKey = Boolean(channel.apiKey.trim());
                            const hasUrl = Boolean(channel.baseUrl.trim());
                            return (
                                <div
                                    key={channel.id}
                                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/50 px-4 py-3"
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="truncate text-sm font-semibold text-foreground">{channel.name || "未命名渠道"}</span>
                                            <Tag className="m-0">{apiFormatLabel(channel.apiFormat)}</Tag>
                                            <Tag color={hasKey && hasUrl ? "green" : "orange"} className="m-0">
                                                <span className="inline-flex items-center gap-1">
                                                    <KeyRound className="size-3" />
                                                    {hasKey ? "密钥已就绪" : "未填密钥"}
                                                </span>
                                            </Tag>
                                            <Tag color="blue" className="m-0">
                                                {channel.models.length} 个模型
                                            </Tag>
                                        </div>
                                        <div className="mt-1 truncate text-xs text-muted-foreground">
                                            {channel.baseUrl || "未填写接口地址"}
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-2">
                                        <Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => setEditingChannelId(channel.id)}>
                                            编辑渠道与模型
                                        </Button>
                                        <Popconfirm
                                            title={`确认删除渠道「${channel.name || "未命名渠道"}」？`}
                                            okText="删除"
                                            cancelText="取消"
                                            onConfirm={() => handleDeleteChannel(channel.id)}
                                        >
                                            <Button size="small" danger icon={<Trash2 className="size-3.5" />} />
                                        </Popconfirm>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂未配置共享渠道，点击右上角「新增渠道」开始配置" />
                )}
            </Card>

            <Card size="small" title="全员默认模型">
                <div className="mb-3 text-xs text-muted-foreground">
                    新成员首次登录或未单独切换模型时，将自动使用下方设定的默认模型；成员仍可在前台下拉切换你开放的其他模型。
                </div>
                <Form layout="vertical" requiredMark={false}>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        {MODEL_GROUPS.map((group) => (
                            <Form.Item key={group.modelKey} label={group.label} className="mb-0">
                                <ModelPicker
                                    config={previewConfig}
                                    value={draft[group.modelKey]}
                                    onChange={(model) => {
                                        setDraft((prev) => ({ ...prev, [group.modelKey]: model }));
                                        setDirty(true);
                                    }}
                                    capability={group.capability}
                                    fullWidth
                                />
                            </Form.Item>
                        ))}
                    </div>
                </Form>
            </Card>

            {dirty ? (
                <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-card/95 px-4 py-3 shadow-lg backdrop-blur-md">
                    <span className="text-xs font-medium text-foreground">你有尚未保存的全局模型修改，保存后将立刻对所有前台成员生效。</span>
                    <Space>
                        <Button size="small" onClick={() => void load()}>
                            放弃修改
                        </Button>
                        <Button size="small" type="primary" icon={<Save className="size-3.5" />} loading={saving} onClick={() => void handleSaveGlobal()}>
                            保存并全员生效
                        </Button>
                    </Space>
                </div>
            ) : null}

            <ChannelEditorDrawer open={Boolean(editingChannel)} channel={editingChannel} onSave={handleSaveChannel} onClose={() => setEditingChannelId("")} />
        </div>
    );
}
