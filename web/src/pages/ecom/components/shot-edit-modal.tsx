import { useEffect, useState } from "react";
import { Button, Input, Modal, Select, Switch } from "antd";
import { RefreshCw } from "lucide-react";

import { RATIO_OPTIONS, SHOT_ROLES, SHOT_ROLE_META, type ShotRole } from "@/lib/ecom/catalog";
import type { PlannedShot } from "@/lib/ecom/planner";

type Props = {
    shot: PlannedShot | null;
    busy: boolean;
    onClose: () => void;
    onSave: (shotId: string, patch: Partial<PlannedShot>, regenerate: boolean) => void;
};

export function ShotEditModal({ shot, busy, onClose, onSave }: Props) {
    const [displayName, setDisplayName] = useState("");
    const [shotRole, setShotRole] = useState<ShotRole>("DETAIL");
    const [size, setSize] = useState("1:1");
    const [headline, setHeadline] = useState("");
    const [subheadline, setSubheadline] = useState("");
    const [prompt, setPrompt] = useState("");
    const [pixelProtected, setPixelProtected] = useState(true);

    useEffect(() => {
        if (!shot) return;
        setDisplayName(shot.displayName);
        setShotRole(shot.shotRole);
        setSize(shot.size);
        setHeadline(shot.headline);
        setSubheadline(shot.subheadline);
        setPrompt(shot.prompt);
        setPixelProtected(shot.pixelProtected);
    }, [shot]);

    const buildPatch = (): Partial<PlannedShot> => ({
        displayName: displayName.trim() || shot?.displayName || "未命名镜头",
        shotRole,
        size,
        headline,
        subheadline,
        prompt,
        pixelProtected,
    });

    return (
        <Modal
            title={shot ? `编辑分镜 #${shot.index + 1} · 改词重绘` : "编辑分镜"}
            open={Boolean(shot)}
            width={640}
            onCancel={onClose}
            footer={
                <div className="flex items-center justify-between gap-2">
                    <Button onClick={onClose}>取消</Button>
                    <div className="flex items-center gap-2">
                        <Button
                            disabled={!shot}
                            onClick={() => {
                                if (!shot) return;
                                onSave(shot.id, buildPatch(), false);
                                onClose();
                            }}
                        >
                            仅保存修改
                        </Button>
                        <Button
                            type="primary"
                            icon={<RefreshCw className="size-3.5" />}
                            disabled={!shot || busy}
                            onClick={() => {
                                if (!shot) return;
                                onSave(shot.id, buildPatch(), true);
                                onClose();
                            }}
                        >
                            保存并重新生成
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="flex flex-col gap-3.5 py-2">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_136px_112px]">
                    <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">镜头名称</label>
                        <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="如：材质细节特写" />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">镜头角色</label>
                        <Select
                            value={shotRole}
                            onChange={(val) => setShotRole(val as ShotRole)}
                            options={SHOT_ROLES.map((role) => ({ value: role, label: SHOT_ROLE_META[role].label }))}
                        />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">画幅比例</label>
                        <Select
                            value={size}
                            onChange={setSize}
                            options={RATIO_OPTIONS.map((item) => ({ value: item.value, label: item.shortLabel }))}
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">画面主标题（留空不出字）</label>
                        <Input value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="简短主标题（2~6 字）" />
                    </div>
                    <div className="flex flex-col gap-1">
                        <label className="text-xs font-medium text-muted-foreground">画面副标题（可选）</label>
                        <Input value={subheadline} onChange={(e) => setSubheadline(e.target.value)} placeholder="核心卖点补充" />
                    </div>
                </div>

                <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-muted-foreground">生图提示词</label>
                        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                            <span>商品像素保真</span>
                            <Switch size="small" checked={pixelProtected} onChange={setPixelProtected} />
                        </label>
                    </div>
                    <Input.TextArea
                        rows={5}
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="描述具体构图、场景、灯光、角度及画面要求"
                    />
                </div>
            </div>
        </Modal>
    );
}
