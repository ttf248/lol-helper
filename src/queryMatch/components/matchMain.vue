<script setup lang="ts">
import MatchList from "./matchList.vue";
import useMatchStore from "@/queryMatch/store";
import { computed, defineAsyncComponent } from "vue";
import { NResult } from "naive-ui";
import LoadingAnime from "@/queryMatch/components/loadingAnime.vue";
const MatchContent = defineAsyncComponent(
  () => import("../common/matchContent.vue"),
);
import {
  MATCH_HISTORY_ENDPOINT_LABELS,
  MATCH_HISTORY_ENDPOINT_PATHS,
  MATCH_HISTORY_SOURCE_LABELS,
} from "@/lcu/aboutMatch";

const matchStore = useMatchStore();
const matchSourceLabel = computed(() => {
  const source = matchStore.matchSource;
  if (source === null) return null;
  if (source === "postgres") return MATCH_HISTORY_SOURCE_LABELS.postgres;
  const endpoints = matchStore.matchSourceEndpoints
    .map((endpoint) => MATCH_HISTORY_ENDPOINT_LABELS[endpoint]);
  const serverLabel = endpoints.length > 0
    ? endpoints.join("、")
    : MATCH_HISTORY_SOURCE_LABELS[source];
  return matchStore.matchLocalCacheUsed && source === "mixed"
    ? `PostgreSQL 本地缓存 + ${serverLabel}`
    : serverLabel;
});
const matchSourceTitle = computed(() =>
  [
    ...matchStore.matchSourceEndpoints.map((endpoint) => MATCH_HISTORY_ENDPOINT_PATHS[endpoint]),
    matchStore.participantsInfo?.dataSource
      ? MATCH_HISTORY_ENDPOINT_PATHS[matchStore.participantsInfo.dataSource]
      : "",
  ]
    .filter(Boolean)
    .join("\n"),
);
const detailSourceLabel = computed(() => {
  const source = matchStore.participantsInfo?.dataSource;
  return source ? MATCH_HISTORY_ENDPOINT_LABELS[source] : null;
});
const searchSum = (target: import("@/queryMatch/store").SummonerInitTarget) => {
  matchStore.init(target);
};
</script>

<template>
  <div class="match-main">
    <div class="match-main-body">
      <match-list />
      <div
        class="match-detail-pane"
        :key="matchStore.participantsInfo?.gameId ?? 'match-detail-loading'"
        v-if="matchStore.participantsInfo !== null"
      >
        <match-content
          :header-info="matchStore.participantsInfo.headerInfo"
          :team-one="matchStore.participantsInfo.teamOne"
          :team-two="matchStore.participantsInfo.teamTwo"
          :queue-id="matchStore.participantsInfo.queueId"
          :summoner-id="matchStore.summonerId"
          :is-game-in="false"
          :game-id="matchStore.participantsInfo.gameId"
          :source-list-label="matchSourceLabel"
          :source-detail-label="detailSourceLabel"
          :source-title="matchSourceTitle"
          @change-sum="searchSum"
        />
      </div>
      <div
        class="w-full h-full flex justify-center items-center"
        v-else-if="matchStore.detailLoading"
      >
        <loading-anime />
      </div>
      <div
        class="w-full h-full flex justify-center items-center"
        v-else-if="!matchStore.matchLoading && matchStore.participantsInfo === null"
      >
        <n-result
          size="large"
          status="418"
          title="获取当前战绩数据异常"
          :description="matchStore.matchError || '请在左侧切换其它战绩，尝试再次获取数据。'"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.match-main {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding-top: 6px;
  box-sizing: border-box;
}

.match-main-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  gap: 12px;
}

.match-detail-pane {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  padding: 0 12px 10px 0;
  overflow-y: auto;
}
</style>
