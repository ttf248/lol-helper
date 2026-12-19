import { analyze, unpackJob, type AnalysisJob, type packJob } from "@/shared/domain/party/analysisJob";
import { buildHistoryEvidence } from "@/shared/domain/party/historyEvidence";

let previous: AnalysisJob | undefined;
self.onmessage = ({ data }: MessageEvent<ReturnType<typeof packJob>>) => {
  const job = unpackJob(data, previous);
  buildHistoryEvidence(job.snapshots, previous?.snapshots);
  previous = job;
  self.postMessage(analyze(job));
};
