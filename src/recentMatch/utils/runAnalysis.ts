import { analyze, packJob, type AnalysisJob, type AnalysisResult } from "@/shared/domain/party/analysisJob";
import { logger } from "@/utils/logger";

export function createAnalysisSession(signal: AbortSignal) {
  let worker: Worker | undefined;
  let previous: AnalysisJob | undefined;
  const close = () => {
    worker?.terminate();
    worker = undefined;
    previous = undefined;
    signal.removeEventListener("abort", close);
  };
  signal.addEventListener("abort", close, {once: true});

  async function run(job: AnalysisJob): Promise<AnalysisResult> {
    signal.throwIfAborted();
    let cancel: (() => void) | undefined;
    try {
      worker ??= new Worker(new URL("../analysis.worker.ts", import.meta.url), {type: "module"});
      const instance = worker;
      const result = await new Promise<AnalysisResult>((resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, {once: true});
        instance.onmessage = e => resolve(e.data);
        instance.onerror = e => { e.preventDefault(); reject(new Error(e.message)); };
        instance.onmessageerror = () => reject(new Error("Worker response could not be decoded"));
        instance.postMessage(packJob(job, previous));
      });
      signal.throwIfAborted();
      previous = job;
      return result;
    } catch (error) {
      signal.throwIfAborted();
      worker?.terminate();
      worker = undefined;
      previous = undefined;
      logger.warn({ tag: "recent.worker", message: String(error) });
      return analyze(job);
    } finally {
      if (cancel) signal.removeEventListener("abort", cancel);
    }
  }
  return { run, close };
}
