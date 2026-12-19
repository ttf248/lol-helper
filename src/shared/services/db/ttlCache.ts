import { Lru } from "@/utils/lru";
import { logger } from "@/utils/logger";

/**
 * 通用 TTL 缓存 + invoke 包装：把"先查缓存 → 命中即返回 → 未命中 invoke →
 * 命中后写回缓存 → 失败打日志并返回 null"这一长串样板折叠成一个工厂。
 *
 * 用法见 databaseCache.ts。复用了 aboutMatch.ts 已有的 in-flight 合并思路，
 * 同一 key 多个并发请求只触发一次 invoke，命中后所有等待者都拿到同一 Promise。
 */
export interface TtlCache<K, V> {
    get(key: K): V | null;
    set(key: K, value: V): void;
    delete(key: K): void;
    clear(): void;
    size(): number;
}

export interface CreateTtlCacheOptions<K, V> {
    ttlMs: number;
    invoke: (key: K) => Promise<V | null>;
    /** 仅返回非 null 时才写入缓存。默认 true。 */
    cacheOnTruthy?: boolean;
    onFetched?: (value: V) => void;
    op: string;
    /** 错误 / 命中日志的扩展字段。 */
    context?: (key: K) => Record<string, unknown>;
}

const isFresh = <V>(
    entry: { value: V; fetchedAt: number } | undefined,
    ttl: number,
): boolean =>
    entry !== undefined && Date.now() - entry.fetchedAt < ttl;

export const createTtlCache = <K, V>({
    ttlMs,
    invoke,
    cacheOnTruthy = true,
    onFetched,
    op,
    context,
}: CreateTtlCacheOptions<K, V>): TtlCache<K, V> & {
    fetch: (key: K) => Promise<V | null>;
    clear: () => void;
} => {
    const store = new Lru<K, { value: V; fetchedAt: number }>(256);
    const inFlight = new Map<K, { token: object; promise: Promise<V | null> }>();

    const fetch = async (key: K): Promise<V | null> => {
        const cached = store.get(key);
        if (isFresh(cached, ttlMs)) {
            logger.debug({
                tag: "db.cache",
                message: "TTL 命中，跳过 invoke",
                context: { op, ...(context?.(key) ?? {}) },
            });
            return cached!.value;
        }
        const startedAt = Date.now();
        const existing = inFlight.get(key);
        if (existing) return existing.promise;
        // 记录查询开始时的代际；写入或清空缓存后，旧查询只能返回给原调用者，
        // 不能再把旧值写回缓存。
        const token = {};
        const promise = (async () => {
            try {
                const value = await invoke(key);
                if (
                    value !== null &&
                    (cacheOnTruthy || value !== undefined) &&
                    inFlight.get(key)?.token === token
                ) {
                    store.set(key, { value, fetchedAt: Date.now() });
                    onFetched?.(value);
                    logger.debug({
                        tag: "db.cache",
                        message: "TTL 缓存已写入",
                        context: {
                            op,
                            duration_ms: Date.now() - startedAt,
                            ...(context?.(key) ?? {}),
                        },
                    });
                }
                return value;
            } catch (error) {
                logger.warn({
                    tag: "db.cache",
                    message: "TTL 缓存 invoke 失败",
                    context: {
                        op,
                        duration_ms: Date.now() - startedAt,
                        error: String(error).slice(0, 500),
                        ...(context?.(key) ?? {}),
                    },
                });
                return null;
            }
        })().finally(() => {
            if (inFlight.get(key)?.token === token) inFlight.delete(key);
        });
        inFlight.set(key, {token, promise});
        return promise;
    };

    return {
        fetch,
        get: (key) => {
            const entry = store.get(key);
            return isFresh(entry, ttlMs) ? entry!.value : null;
        },
        set: (key, value) => {
            // 外部 set（例如跨维度回填 summoner cache）应覆盖并发旧查询，
            // 不能让旧 Promise 完成后再次覆盖这个新值。
            inFlight.delete(key);
            store.set(key, { value, fetchedAt: Date.now() });
        },
        delete: (key) => {
            inFlight.delete(key);
            store.delete(key);
        },
        clear: () => {
            inFlight.clear();
            store.clear();
        },
        size: () => store.size,
    };
};
