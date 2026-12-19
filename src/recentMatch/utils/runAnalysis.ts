import { analyze, type AnalysisJob, type AnalysisResult } from "@/shared/domain/party/analysisJob";
import { logger } from "@/utils/logger";

export async function runAnalysis(job: AnalysisJob, signal?: AbortSignal): Promise<AnalysisResult> {
  signal?.throwIfAborted();
  let worker: Worker | undefined;
  let cancel: (() => void) | undefined;
  try {
    const instance = new Worker(new URL("../analysis.worker.ts", import.meta.url), { type: "module" });
    worker = instance;
    return await new Promise<AnalysisResult>((resolve, reject) => {
      cancel = () => reject(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      instance.onmessage = e => resolve(e.data);
      instance.onerror = e => { e.preventDefault(); reject(new Error(e.message)); };
      instance.onmessageerror = () => reject(new Error("Worker response could not be decoded"));
      instance.postMessage(job);
    });
  } catch (error) {
    signal?.throwIfAborted();
    logger.warn({ tag: "recent.worker", message: String(error) });
    return analyze(job);
  } finally {
    if (cancel) signal?.removeEventListener("abort", cancel);
    worker?.terminate();
  }
}
