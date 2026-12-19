import { lcuStatus } from "@/utils/lcuStatus";
import { readConfigSetting } from "@/shared/services/config";
import { fetch } from "@tauri-apps/plugin-http";
import { logger } from "@/utils/logger";

export const requestFetch = async <T>(
  url: string,
  method: string,
  body?: string,
  timeout?: number,
): Promise<T | null> => {
  const controller = new AbortController();
  const timer = timeout && timeout > 0
    ? setTimeout(() => controller.abort(), timeout)
    : undefined;
  const startedAt = Date.now();
  try {
    logger.info({
      tag: "shared.http",
      message: "外部 HTTP 请求发起",
      context: {
        url,
        method,
        body_chars: body?.length ?? 0,
        timeout_ms: timeout ?? null,
      },
    }, body && body.length > 0 ? body : undefined);
    const res = await fetch(url, {
      method,
      body,
      connectTimeout: timeout,
      signal: controller.signal,
    });

    if (res.status === 200) {
      const text = await res.text();
      logger.info({
        tag: "shared.http",
        message: "外部 HTTP 响应成功",
        context: {
          url,
          method,
          status: res.status,
          response_chars: text.length,
          duration_ms: Date.now() - startedAt,
        },
        durationMs: Date.now() - startedAt,
      }, text);
      try {
        return JSON.parse(text) as T;
      } catch (error) {
        logger.warn({
          tag: "shared.http",
          message: "外部 HTTP 响应 JSON 解析失败",
          context: {
            url,
            method,
            status: res.status,
            error: String(error).slice(0, 500),
            response_chars: text.length,
            duration_ms: Date.now() - startedAt,
          },
        }, text);
        return null;
      }
    }
    const text = await res.text().catch(() => "");
    logger.warn({
      tag: "shared.http",
      message: "外部 HTTP 状态码非 200",
      context: {
        url,
        method,
        status: res.status,
        response_chars: text.length,
        duration_ms: Date.now() - startedAt,
      },
    }, text);
    return null;
  } catch (error) {
    logger.warn({
      tag: "shared.http",
      message: "外部 HTTP 请求失败",
      context: {
        url,
        method,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
};

let moderationCooldown = 0;

export const setModerationCooldownUntil = (timestampMs: number) => {
  moderationCooldown = timestampMs;
};

export const canRefreshModeration = () =>
  lcuStatus.connected &&
  readConfigSetting().enableRemoteModeration &&
  Date.now() >= moderationCooldown;
