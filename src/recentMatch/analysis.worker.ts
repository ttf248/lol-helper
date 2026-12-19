import { analyze, type AnalysisJob } from "./utils/analysisJob";

self.onmessage = ({ data }: MessageEvent<AnalysisJob>) => self.postMessage(analyze(data));
