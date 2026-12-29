import { Alert, App, Button, Form, Input, Modal, Radio, Select, Switch, Tabs } from "antd";
import { Download, LogIn, Pencil, Plus, ShieldCheck, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";

import { ModelPicker } from "@/components/model-picker";
import { videoResolutionOptions } from "@/components/video-settings-panel";
import { ChannelEditorDrawer } from "@/components/layout/channel-editor-drawer";
import { ConfigLocalProxy } from "@/components/layout/config-local-proxy";
import { ConfigPromptSources } from "@/components/layout/config-prompt-sources";
import { ConfigLocalStorage } from "@/components/layout/config-local-storage";
import { exportAppConfig, importAppConfig } from "@/services/config-file";
import { audioFormatOptions, audioVoiceOptions, normalizeAudioSpeedValue } from "@/lib/audio-generation";
import { computeMediaSize, inferMediaRatio, inferMediaScale, mediaScaleOptions, parseVideoResolution } from "@/lib/media-size";
import { createModelChannel, modelOptionsFromChannels, normalizeModelOptionValue, selectableModelsByCapability, useConfigStore, type AiConfig, type ApiCallFormat, type ConfigTabKey, type ModelCapability, type ModelChannel } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

type ModelGroup = {
    capability: ModelCapability;
    modelKey: "imageModel" | "videoModel" | "textModel" | "audioModel";
    labelKey: string;
};

const modelGroups: ModelGroup[] = [
    { capability: "image", modelKey: "imageModel", labelKey: "config.preferences.defaultImageModel" },
    { capability: "video", modelKey: "videoModel", labelKey: "config.preferences.defaultVideoModel" },
    { capability: "text", modelKey: "textModel", labelKey: "config.preferences.defaultTextModel" },
    { capability: "audio", modelKey: "audioModel", labelKey: "config.preferences.defaultAudioModel" },
];

export function AppConfigPanel({ showDoneButton = false, initialTab = "channels" }: { showDoneButton?: boolean; initialTab?: ConfigTabKey }) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const configInputRef = useRef<HTMLInputElement>(null);
    const user = useUserStore((state) => state.user);
    const isAdmin = user?.role === "admin";
    const isManagedMember = Boolean(user && user.role !== "admin");
    const hasGlobalChannels = useConfigStore((state) => state.hasGlobalChannels);
    const defaultTab: ConfigTabKey = isManagedMember && (initialTab === "channels" || initialTab === "local-proxy") ? "preferences" : initialTab;
    const [activeTab, setActiveTab] = useState<ConfigTabKey>(defaultTab);
    const [editingChannelId, setEditingChannelId] = useState("");
    const config = useConfigStore((state) => state.config);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const shouldPromptContinue = useConfigStore((state) => state.shouldPromptContinue);
    const setConfigDialogOpen = useConfigStore((state) => state.setConfigDialogOpen);
    const clearPromptContinue = useConfigStore((state) => state.clearPromptContinue);
    const editingChannel = config.channels.find((channel) => channel.id === editingChannelId) || null;
    const imageResolutionOptions = mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? t("settingsPanels.common.auto") : value.toUpperCase() }));
    useEffect(() => {
        setActiveTab(isManagedMember && (initialTab === "channels" || initialTab === "local-proxy") ? "preferences" : initialTab);
    }, [initialTab, isManagedMember]);

    const saveConfig = (nextConfig: AiConfig) => {
        (Object.keys(nextConfig) as Array<keyof AiConfig>).forEach((key) => updateConfig(key, nextConfig[key]));
    };

    const finishConfig = () => {
        setConfigDialogOpen(false);
        if (isManagedMember) {
            message.success(t("config.saved"));
            clearPromptContinue();
            return;
        }
        const ready = config.channels.some((channel) => channel.baseUrl.trim() && channel.apiKey.trim() && channel.models.length);
        if (!ready) return;
        message.success(t(shouldPromptContinue ? "config.savedContinue" : "config.saved"));
        clearPromptContinue();
    };

    const loadConfigFile = async (file: File) => {
        try {
            await importAppConfig(file);
            message.success(t("config.imported"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("config.importFailed"));
        } finally {
            if (configInputRef.current) configInputRef.current.value = "";
        }
    };

    const updateChannels = (channels: ModelChannel[]) => saveConfig(withChannels(config, channels));

    const addChannel = () => {
        const channel = createModelChannel({ name: t("config.channels.numberedName", { count: config.channels.length + 1 }) });
        updateChannels([...config.channels, channel]);
        setEditingChannelId(channel.id);
    };

    const deleteChannel = (id: string) => {
        if (config.channels.length <= 1) {
            message.warning(t("config.channels.keepOne"));
            return;
        }
        updateChannels(config.channels.filter((channel) => channel.id !== id));
    };

    const saveChannel = (channel: ModelChannel) => {
        updateChannels(config.channels.map((item) => (item.id === channel.id ? channel : item)));
    };

    const goLogin = () => {
        setConfigDialogOpen(false);
        const from = `${location.pathname}${location.search}`;
        navigate(from && from !== "/" && !from.startsWith("/login") ? `/login?from=${encodeURIComponent(from)}` : "/login");
    };

    const tabItems = [
        ...(!isManagedMember
            ? [
                  {
                      key: "channels",
                      label: t("config.tabs.channels"),
                      children: (
                          <div>
                              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                                  <div className="text-xs text-muted-foreground">{t("config.channels.description")}</div>
                                  <Button type="primary" icon={<Plus className="size-4" />} onClick={addChannel}>
                                      {t("config.channels.add")}
                                  </Button>
                              </div>
                              <div className="space-y-2">
                                  {config.channels.map((channel) => (
                                      <div key={channel.id} className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
                                          <div className="min-w-0">
                                              <div className="truncate text-sm font-semibold">{channel.name || t("config.channels.unnamed")}</div>
                                              <div className="mt-1 truncate text-xs text-muted-foreground">
                                                  {apiFormatLabel(channel.apiFormat)} · {t("config.channels.modelCount", { count: channel.models.length })} · {channel.baseUrl || t("config.channels.missingUrl")}
                                              </div>
                                          </div>
                                          <div className="flex shrink-0 gap-2">
                                              <Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => setEditingChannelId(channel.id)}>
                                                  {t("common.edit")}
                                              </Button>
                                              <Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => deleteChannel(channel.id)} />
                                          </div>
                                      </div>
                                  ))}
                              </div>
                          </div>
                      ),
                  },
                  {
                      key: "local-proxy",
                      label: t("config.tabs.localProxy"),
                      children: <ConfigLocalProxy />,
                  },
              ]
            : []),
        {
            key: "preferences",
            label: t("config.tabs.preferences"),
            children: (
                <Form layout="vertical" requiredMark={false}>
                    <div className="mb-2 text-sm font-semibold">{t("config.preferences.defaultModels")}</div>
                    <div className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        {modelGroups.map((group) => (
                            <Form.Item key={group.modelKey} label={t(group.labelKey)} className="mb-0">
                                <ModelPicker config={config} value={config[group.modelKey]} onChange={(model) => updateConfig(group.modelKey, model)} capability={group.capability} fullWidth />
                            </Form.Item>
                        ))}
                    </div>
                    <div className="mb-2 text-sm font-semibold">{t("config.preferences.generation")}</div>
                    <div className="grid gap-4 md:grid-cols-4">
                        <Form.Item label={t("config.preferences.canvasImageCount")} extra={t("config.preferences.canvasImageCountDescription")} className="mb-4">
                            <Input
                                type="number"
                                min={1}
                                max={15}
                                value={config.canvasImageCount}
                                onChange={(event) => updateConfig("canvasImageCount", event.target.value)}
                                onBlur={(event) => updateConfig("canvasImageCount", normalizeImageCount(event.target.value))}
                            />
                        </Form.Item>
                        <Form.Item label={t("config.preferences.imageResolution")} className="mb-4">
                            <Select value={inferMediaScale(config.size)} options={imageResolutionOptions} onChange={(scale) => updateConfig("size", computeMediaSize(scale, inferMediaRatio(config.size)))} />
                        </Form.Item>
                        <Form.Item label={t("config.preferences.videoResolution")} className="mb-4">
                            <Select value={parseVideoResolution(config.vquality)} options={videoResolutionOptions} onChange={(value) => updateConfig("vquality", value)} />
                        </Form.Item>
                        <Form.Item label={t("config.preferences.audioVoice")} className="mb-4">
                            <Select value={config.audioVoice} options={audioVoiceOptions} onChange={(value) => updateConfig("audioVoice", value)} />
                        </Form.Item>
                        <Form.Item label={t("config.preferences.audioFormat")} className="mb-4">
                            <Select value={config.audioFormat} options={audioFormatOptions} onChange={(value) => updateConfig("audioFormat", value)} />
                        </Form.Item>
                        <Form.Item label={t("config.preferences.audioSpeed")} className="mb-4">
                            <Input
                                type="number"
                                min={0.25}
                                max={4}
                                step={0.05}
                                value={config.audioSpeed}
                                onChange={(event) => updateConfig("audioSpeed", event.target.value)}
                                onBlur={(event) => updateConfig("audioSpeed", normalizeAudioSpeedValue(event.target.value))}
                            />
                        </Form.Item>
                    </div>
                    <Form.Item label={t("config.preferences.regenerateBehavior")} className="mb-4">
                        <Radio.Group value={config.nodeRegenerateBehavior} onChange={(event) => updateConfig("nodeRegenerateBehavior", event.target.value)} className="flex flex-col gap-2">
                            <Radio value="overwrite">
                                <span className="block text-sm font-medium">{t("config.preferences.regenerateBehaviorOverwrite")}</span>
                                <span className="mt-0.5 block text-xs opacity-60">{t("config.preferences.regenerateBehaviorOverwriteDescription")}</span>
                            </Radio>
                            <Radio value="new-node">
                                <span className="block text-sm font-medium">{t("config.preferences.regenerateBehaviorNewNode")}</span>
                                <span className="mt-0.5 block text-xs opacity-60">{t("config.preferences.regenerateBehaviorNewNodeDescription")}</span>
                            </Radio>
                        </Radio.Group>
                    </Form.Item>
                    <Form.Item className="mb-4">
                        <div className="flex items-center justify-between gap-3">
                            <span className="text-sm">{t("config.preferences.autoFocusOnSelect")}</span>
                            <Switch checked={config.autoFocusOnSelect} onChange={(checked) => updateConfig("autoFocusOnSelect", checked)} />
                        </div>
                    </Form.Item>
                    <Form.Item label={t("config.preferences.audioInstructions")} className="mb-4">
                        <Input.TextArea rows={2} value={config.audioInstructions} placeholder={t("config.preferences.audioInstructionsPlaceholder")} onChange={(event) => updateConfig("audioInstructions", event.target.value)} />
                    </Form.Item>
                    <Form.Item label={t("config.preferences.systemPrompt")} className="mb-0">
                        <Input.TextArea rows={4} value={config.systemPrompt} placeholder={t("config.preferences.systemPromptPlaceholder")} onChange={(event) => updateConfig("systemPrompt", event.target.value)} />
                    </Form.Item>
                </Form>
            ),
        },
        {
            key: "prompt-sources",
            label: t("config.tabs.promptSources"),
            children: <ConfigPromptSources />,
        },
        {
            key: "local-storage",
            label: t("config.tabs.localStorage"),
            children: <ConfigLocalStorage active={activeTab === "local-storage"} />,
        },
    ];

    return (
        <>
            {isManagedMember ? (
                <Alert
                    type={hasGlobalChannels ? "info" : "warning"}
                    showIcon
                    className="mb-3 rounded-xl"
                    message={hasGlobalChannels ? "模型与接口渠道已由管理员统一配置" : "管理员尚未配置可用模型渠道"}
                    description={
                        hasGlobalChannels
                            ? "您无需填写任何 API Key，登录后即可直接选用管理员开放的全部模型；下方仅调整您的个人默认模型与创作习惯。"
                            : "请联系管理员在管理后台「模型与渠道」中配置模型后，刷新页面即可使用。"
                    }
                />
            ) : isAdmin ? (
                <Alert
                    type="info"
                    showIcon
                    className="mb-3 rounded-xl"
                    message="管理员全局模型配置"
                    description="在此处修改渠道或默认模型会同步为全员共享配置，也可前往管理后台集中维护。"
                    action={
                        <Button
                            size="small"
                            icon={<ShieldCheck className="size-3.5" />}
                            onClick={() => {
                                setConfigDialogOpen(false);
                                navigate("/admin?tab=models");
                            }}
                        >
                            前往后台配置
                        </Button>
                    }
                />
            ) : (
                <Alert
                    type="info"
                    showIcon
                    className="mb-3 rounded-xl"
                    message="登录团队账号即可免配置直接使用"
                    description="如果你有管理员分配的账号，登录后会自动载入管理员配好的生图与多模态模型，无需手动填写 API Key。"
                    action={
                        <Button size="small" type="primary" icon={<LogIn className="size-3.5" />} onClick={goLogin}>
                            去登录
                        </Button>
                    }
                />
            )}

            {!isManagedMember ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                    <div className="text-xs text-muted-foreground">{t("config.fileSecurity")}</div>
                    <div className="flex gap-2">
                        <Button icon={<Upload className="size-4" />} onClick={() => configInputRef.current?.click()}>
                            {t("config.import")}
                        </Button>
                        <Button icon={<Download className="size-4" />} onClick={exportAppConfig}>
                            {t("config.export")}
                        </Button>
                        <input ref={configInputRef} type="file" accept="application/json,.json" className="hidden" onChange={(event) => event.target.files?.[0] && void loadConfigFile(event.target.files[0])} />
                    </div>
                </div>
            ) : null}

            <Tabs activeKey={activeTab} onChange={(key) => setActiveTab(key as ConfigTabKey)} items={tabItems} />
            {showDoneButton ? (
                <div className="mt-4 flex justify-end">
                    <Button type="primary" onClick={finishConfig}>
                        {t("common.done")}
                    </Button>
                </div>
            ) : null}
            {!isManagedMember ? (
                <ChannelEditorDrawer open={Boolean(editingChannel)} channel={editingChannel} onSave={saveChannel} onClose={() => setEditingChannelId("")} />
            ) : null}
        </>
    );
}

export function AppConfigModal() {
    const { t } = useTranslation();
    const isConfigOpen = useConfigStore((state) => state.isConfigOpen);
    const configTab = useConfigStore((state) => state.configTab);
    const setConfigDialogOpen = useConfigStore((state) => state.setConfigDialogOpen);
    return (
        <Modal
            title={
                <div>
                    <div className="text-lg font-semibold">{t("config.title")}</div>
                    <div className="mt-1 text-xs font-normal text-muted-foreground">{t("config.modalDescription")}</div>
                </div>
            }
            open={isConfigOpen}
            width={980}
            centered
            onCancel={() => setConfigDialogOpen(false)}
            styles={{ body: { maxHeight: "72vh", overflowY: "auto", paddingRight: 12 } }}
            footer={null}
        >
            <AppConfigPanel showDoneButton initialTab={configTab} />
        </Modal>
    );
}

function withChannels(config: AiConfig, channels: ModelChannel[]): AiConfig {
    const next: AiConfig = {
        ...config,
        channels,
        models: modelOptionsFromChannels(channels),
        baseUrl: channels[0]?.baseUrl || config.baseUrl,
        apiKey: channels[0]?.apiKey || config.apiKey,
        apiFormat: channels[0]?.apiFormat || config.apiFormat,
    };
    return {
        ...next,
        imageModel: pickDefaultModel(next, "image", config.imageModel),
        videoModel: pickDefaultModel(next, "video", config.videoModel),
        textModel: pickDefaultModel(next, "text", config.textModel),
        audioModel: pickDefaultModel(next, "audio", config.audioModel),
    };
}

function pickDefaultModel(config: AiConfig, capability: ModelCapability, current: string) {
    const options = selectableModelsByCapability(config, capability);
    const normalized = normalizeModelOptionValue(current, config.channels);
    return options.includes(normalized) ? normalized : options[0] || "";
}

function normalizeImageCount(value: string) {
    return String(Math.max(1, Math.min(15, Math.floor(Math.abs(Number(value)) || 3))));
}

function apiFormatLabel(apiFormat: ApiCallFormat) {
    if (apiFormat === "gemini") return "Gemini";
    return "OpenAI";
}
