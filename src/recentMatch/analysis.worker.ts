import { analyze, type AnalysisJob } from "@/shared/domain/party/analysisJob";

self.onmessage = ({ data }: MessageEvent<AnalysisJob>) => self.postMessage(analyze(data));
