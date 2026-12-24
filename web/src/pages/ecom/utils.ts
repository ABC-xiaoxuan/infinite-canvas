export type FriendlyErrorInfo = {
    summary: string;
    detail?: string;
};

/** 将原始 HTTP / HTML / 网络报错提炼为简明中文摘要，保留原始细节按需查看。 */
export function formatShotError(raw?: string): FriendlyErrorInfo {
    const text = (raw || "").trim();
    if (!text) return { summary: "生成失败" };

    if (/504|Gateway Time-?out/i.test(text)) {
        return { summary: "504 上游网关超时，建议重试或降低并发", detail: text };
    }
    if (/502|Bad Gateway/i.test(text)) {
        return { summary: "502 上游网关异常，建议稍后重试", detail: text };
    }
    if (/503|Service Unavailable|No available compatible accounts/i.test(text)) {
        return { summary: "503 上游通道繁忙或暂无可用账号", detail: text };
    }
    if (/429|Too Many Requests|rate limit/i.test(text)) {
        return { summary: "429 请求过于频繁，请调低并发后重试", detail: text };
    }
    if (/401|403|GROUP_NOT_ALLOWED|Unauthorized|Forbidden/i.test(text)) {
        return { summary: "鉴权失败，请检查模型渠道密钥与权限", detail: text };
    }
    if (/INCOMPLETE_CHUNKED|stream-interrupted|aborted|已取消/i.test(text)) {
        return { summary: text === "已取消" ? "已取消生成" : "响应流中断，请重新生成", detail: text === "已取消" ? undefined : text };
    }
    if (/HTML 错误页面|<html/i.test(text)) {
        return { summary: "上游返回异常错误页，请检查渠道状态", detail: text };
    }

    if (text.length <= 42) {
        return { summary: text };
    }
    return {
        summary: `${text.slice(0, 40)}…`,
        detail: text,
    };
}

export function formatRelativeTime(timestamp: number): string {
    const diff = Date.now() - timestamp;
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
