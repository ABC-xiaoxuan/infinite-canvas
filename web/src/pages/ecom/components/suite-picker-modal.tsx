import { useEffect, useState } from "react";
import { Checkbox, Empty, Input, Modal, Pagination, Select, Spin, Tag, Typography } from "antd";
import { Search } from "lucide-react";

import { getEcomSuite, listEcomSuites, type SuiteCategoryNode, type SuiteDetail, type SuiteIndexItem } from "@/services/api/ecom";
import { SHOT_ROLE_META } from "@/lib/ecom/catalog";

type Props = {
    open: boolean;
    selectedSuiteId?: string;
    onClose: () => void;
    onSelect: (suite: SuiteDetail, selectedShotIds: string[]) => void;
};

const PAGE_SIZE = 24;

export function SuitePickerModal({ open, selectedSuiteId, onClose, onSelect }: Props) {
    const [q, setQ] = useState("");
    const [l1, setL1] = useState<string>("");
    const [l2, setL2] = useState<string>("");
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(false);
    const [total, setTotal] = useState(0);
    const [categories, setCategories] = useState<SuiteCategoryNode[]>([]);
    const [items, setItems] = useState<SuiteIndexItem[]>([]);

    const [activeDetail, setActiveDetail] = useState<SuiteDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [checkedShotIds, setCheckedShotIds] = useState<string[]>([]);

    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        setLoading(true);
        listEcomSuites({ q: q.trim() || undefined, l1: l1 || undefined, l2: l2 || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
            .then((res) => {
                if (cancelled) return;
                setTotal(res.total);
                setCategories(res.categories);
                setItems(res.items);
            })
            .catch(() => {
                if (!cancelled) {
                    setTotal(0);
                    setItems([]);
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, q, l1, l2, page]);

    const openSuiteDetail = async (id: string) => {
        setDetailLoading(true);
        try {
            const suite = await getEcomSuite(id);
            setActiveDetail(suite);
            setCheckedShotIds(suite.shots.map((shot) => shot.shotId));
        } finally {
            setDetailLoading(false);
        }
    };

    useEffect(() => {
        if (open && selectedSuiteId && activeDetail?.id !== selectedSuiteId) {
            void openSuiteDetail(selectedSuiteId);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, selectedSuiteId]);

    const l2Options = categories.find((cat) => cat.l1 === l1)?.children || [];

    return (
        <Modal
            title={`选择内置电商套图库（共 ${total} 套匹配）`}
            open={open}
            width={980}
            onCancel={onClose}
            okText={activeDetail ? `使用该套图（已选 ${checkedShotIds.length} 镜）` : "请先点击左侧选择套图"}
            okButtonProps={{ disabled: !activeDetail || checkedShotIds.length === 0 }}
            onOk={() => {
                if (!activeDetail || !checkedShotIds.length) return;
                onSelect(activeDetail, checkedShotIds);
                onClose();
            }}
        >
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Input
                    allowClear
                    className="min-w-52 flex-1"
                    prefix={<Search className="size-4 text-muted-foreground" />}
                    placeholder="搜索品类、商品名或关键词（如：美发椅、护肤、连衣裙、保温杯）"
                    value={q}
                    onChange={(e) => {
                        setQ(e.target.value);
                        setPage(1);
                    }}
                />
                <Select
                    allowClear
                    placeholder="一级类目"
                    className="w-40"
                    value={l1 || undefined}
                    options={categories.map((cat) => ({ value: cat.l1, label: `${cat.l1} (${cat.count})` }))}
                    onChange={(val) => {
                        setL1(val || "");
                        setL2("");
                        setPage(1);
                    }}
                />
                <Select
                    allowClear
                    disabled={!l1}
                    placeholder="二级类目"
                    className="w-40"
                    value={l2 || undefined}
                    options={l2Options.map((cat) => ({ value: cat.l2, label: `${cat.l2} (${cat.count})` }))}
                    onChange={(val) => {
                        setL2(val || "");
                        setPage(1);
                    }}
                />
            </div>

            <div className="grid h-[500px] grid-cols-1 gap-3 md:grid-cols-[1.15fr_1fr]">
                <div className="flex min-h-0 flex-col rounded-lg border border-border">
                    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-2">
                        {loading ? (
                            <div className="flex h-full items-center justify-center">
                                <Spin />
                            </div>
                        ) : !items.length ? (
                            <Empty description="暂无匹配套图（请确认后端服务已启动）" className="my-16" />
                        ) : (
                            <div className="grid grid-cols-1 gap-2">
                                {items.map((item) => {
                                    const active = activeDetail?.id === item.id;
                                    return (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => void openSuiteDetail(item.id)}
                                            className={`flex flex-col gap-1 rounded-md border p-2.5 text-left transition ${
                                                active ? "border-primary bg-primary/5" : "border-border hover:border-primary/50"
                                            }`}
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="truncate text-sm font-medium">{item.name}</span>
                                                <Tag className="m-0 shrink-0">{item.shotCount} 镜</Tag>
                                            </div>
                                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                                <span>{item.l1}</span>
                                                <span>/</span>
                                                <span>{item.l2}</span>
                                            </div>
                                            {item.description ? <p className="line-clamp-1 text-xs text-muted-foreground">{item.description}</p> : null}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                    <div className="flex justify-end border-t border-border px-2 py-2">
                        <Pagination size="small" current={page} pageSize={PAGE_SIZE} total={total} showSizeChanger={false} onChange={setPage} />
                    </div>
                </div>

                <div className="thin-scrollbar flex min-h-0 flex-col gap-3 overflow-y-auto rounded-lg border border-border p-3">
                    {detailLoading ? (
                        <div className="flex h-full items-center justify-center">
                            <Spin />
                        </div>
                    ) : !activeDetail ? (
                        <Empty description="点击左侧套图查看风格锁与分镜结构" className="my-20" />
                    ) : (
                        <>
                            <div>
                                <div className="text-sm font-semibold">{activeDetail.name}</div>
                                <Typography.Paragraph className="mb-2 mt-1 text-xs text-muted-foreground" ellipsis={{ rows: 2 }}>
                                    {activeDetail.description || `${activeDetail.category.l1} / ${activeDetail.category.l2} / ${activeDetail.category.leaf}`}
                                </Typography.Paragraph>
                                {activeDetail.styleLock?.palette?.length ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                        {activeDetail.styleLock.palette.map((color) => (
                                            <span key={`${color.name}-${color.hex}`} className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs">
                                                <span className="size-3 rounded-sm border border-border" style={{ backgroundColor: color.hex }} />
                                                {color.name}
                                            </span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>

                            <div className="flex items-center justify-between border-t border-border pt-2">
                                <span className="text-xs font-medium">包含分镜（勾选需要生成的镜头）</span>
                                <Checkbox
                                    checked={checkedShotIds.length === activeDetail.shots.length}
                                    indeterminate={checkedShotIds.length > 0 && checkedShotIds.length < activeDetail.shots.length}
                                    onChange={(e) => setCheckedShotIds(e.target.checked ? activeDetail.shots.map((s) => s.shotId) : [])}
                                >
                                    全选
                                </Checkbox>
                            </div>

                            <div className="flex flex-col gap-1.5">
                                {activeDetail.shots.map((shot, idx) => {
                                    const role = SHOT_ROLE_META[shot.shotRole] || SHOT_ROLE_META.DETAIL;
                                    const checked = checkedShotIds.includes(shot.shotId);
                                    return (
                                        <label
                                            key={shot.shotId}
                                            className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-xs transition hover:border-primary/50"
                                        >
                                            <Checkbox
                                                checked={checked}
                                                onChange={(e) =>
                                                    setCheckedShotIds((prev) => (e.target.checked ? [...prev, shot.shotId] : prev.filter((id) => id !== shot.shotId)))
                                                }
                                            />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="font-medium">
                                                        {idx + 1}. {shot.displayName}
                                                    </span>
                                                    <Tag color={role.color} className="m-0 text-[11px]">
                                                        {role.label}
                                                    </Tag>
                                                    {shot.aspectRatio ? <span className="text-muted-foreground">{shot.aspectRatio}</span> : null}
                                                </div>
                                                {shot.intent ? <div className="mt-0.5 text-muted-foreground">{shot.intent}</div> : null}
                                            </div>
                                        </label>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </div>
            </div>
        </Modal>
    );
}
