/** Thin fetch wrapper for the storage server: cookie session, unified error handling, 401 redirect. */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export class ApiError extends Error {
    status: number;
    constructor(status: number, error: string) {
        super(error);
        this.status = status;
    }
}

export async function serverFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path, {
        ...init,
        credentials: "include",
        headers: { "Content-Type": "application/json", ...init?.headers },
    });
    let body: ApiResult<T>;
    try {
        body = (await response.json()) as ApiResult<T>;
    } catch {
        throw new ApiError(response.status, "server-unreachable");
    }
    if (!response.ok || !body.ok) {
        const error = body.ok ? "unknown-error" : body.error;
        if (response.status === 401 && !path.startsWith("/api/auth/")) {
            window.dispatchEvent(new CustomEvent("canvas:unauthorized"));
        }
        throw new ApiError(response.status, error);
    }
    return body.data;
}

export function serverJsonInit(method: string, payload: unknown): RequestInit {
    return { method, body: JSON.stringify(payload) };
}
