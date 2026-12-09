/** 以固定并发上限执行任务；signal 中止后不再启动新任务。单项失败不影响其他项，不自动重试。 */
export async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T, index: number) => Promise<void>, signal?: AbortSignal) {
    let cursor = 0;
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        while (cursor < items.length && !signal?.aborted) {
            const index = cursor++;
            try {
                await worker(items[index], index);
            } catch {
                // worker 自己负责记录失败状态
            }
        }
    });
    await Promise.all(runners);
}
