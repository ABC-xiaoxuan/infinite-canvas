import { serverFetch } from "@/services/api/server-client";
import type { ShotRole } from "@/lib/ecom/catalog";

export type SuiteIndexItem = {
    id: string;
    name: string;
    l1: string;
    l2: string;
    leaf: string;
    description: string;
    shotCount: number;
};

export type SuiteCategoryNode = {
    l1: string;
    count: number;
    children: Array<{ l2: string; count: number }>;
};

export type SuiteShotDefinition = {
    shotId: string;
    order: number;
    shotRole: ShotRole;
    displayName: string;
    intent?: string;
    mode?: "CREATIVE" | "PIXEL_PROTECTED";
    aspectRatio?: string;
    camera?: string;
    lighting?: string;
    background?: string;
    productOccupancy?: string;
    whitespace?: string;
    textZone?: string;
    promptTemplate: string;
};

export type SuiteDetail = {
    id: string;
    name: string;
    description?: string;
    category: { l1: string; l2: string; leaf: string };
    styleLock?: { direction?: string; lockText?: string; palette?: Array<{ name: string; hex: string }> };
    shots: SuiteShotDefinition[];
};

export async function listEcomSuites(params: { q?: string; l1?: string; l2?: string; limit?: number; offset?: number } = {}) {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.l1) query.set("l1", params.l1);
    if (params.l2) query.set("l2", params.l2);
    if (params.limit) query.set("limit", String(params.limit));
    if (params.offset) query.set("offset", String(params.offset));
    const suffix = query.toString() ? `?${query.toString()}` : "";
    return serverFetch<{ total: number; categories: SuiteCategoryNode[]; items: SuiteIndexItem[] }>(`/api/ecom/suites${suffix}`);
}

export async function getEcomSuite(id: string) {
    const res = await serverFetch<{ suite: SuiteDetail }>(`/api/ecom/suites/${encodeURIComponent(id)}`);
    return res.suite;
}
