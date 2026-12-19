<script setup lang="ts">
import { assetPlaceholder } from "@/utils/assetUrl";
import { ref, watch } from "vue";
import { NIcon, NAvatar, NTag, NList, NListItem, NPopover } from "naive-ui";
import { ThumbUp, ThumbDown } from "@vicons/tabler";
import useMatchStore from "@/queryMatch/store";

const curMatch = ref(0);
const matchStore = useMatchStore();

watch(() => matchStore.matchList, () => {
  curMatch.value = 0;
});

const renderMatch = (index: number, gameId: number) => {
  curMatch.value = index;
  matchStore.getMatchDetail(gameId);
};

const formatDateTime = (datePart?: string, timePart?: string) =>
  [datePart?.trim(), timePart?.trim()].filter(Boolean).join(" ");

const hoverSummary = (match: any) => {
  const kda = `${match.kills}/${match.deaths}/${match.assists}`;
  const kdaRatio =
    match.deaths === 0
      ? "完美"
      : ((match.kills + match.assists) / match.deaths).toFixed(2);
  return {
    kda,
    kdaRatio,
    gameModel: match.gameModel,
    startTime: formatDateTime(match.matchTime, match.startTime),
    isWin: match.isWin,
  };
};
</script>

<template>
  <div class="match-history-list">
    <n-list>
      <n-list-item
        v-for="(match, index) in matchStore.matchList"
        :key="match.gameId"
        :class="{ selected: index === curMatch, loss: !match.isWin }"
      >
        <n-popover
          trigger="hover"
          placement="right-start"
          :show-arrow="false"
          :delay="220"
          style="padding: 8px 12px"
        >
          <template #trigger>
            <div class="match-row" @click="renderMatch(index, match.gameId)">
              <n-avatar
                :bordered="false"
                :size="40"
                :src="match.champImgUrl"
                :fallback-src="assetPlaceholder"
                class="match-avatar"
              />
              <div class="match-row-body">
                <div class="match-row-top">
                  <n-tag
                    size="small"
                    :type="match.isWin ? 'success' : 'error'"
                    :bordered="false"
                    class="match-kda-tag"
                  >
                    {{ match.isWin ? "胜" : "负" }} {{ match.kills }}-{{ match.deaths }}-{{ match.assists }}
                  </n-tag>

                  <n-tag
                    size="small"
                    :type="index === curMatch ? 'warning' : 'default'"
                    :bordered="false"
                    class="match-score-tag"
                  >
                    <span class="match-score-inner">
                      <n-icon size="13">
                        <ThumbUp v-if="match.kda >= 9" />
                        <ThumbDown v-else />
                      </n-icon>
                      {{ match.kda }}
                    </span>
                  </n-tag>
                </div>
                <div class="match-history-meta">
                  <span class="match-meta-time">{{ match.matchTime }} <span class="match-clock">{{ match.startTime }}</span></span>
                  <span class="match-history-meta-game" :title="match.gameModel">
                    {{ match.gameModel }}
                    <span
                      v-if="match.detailAvailable"
                      class="match-cached-dot"
                      title="已缓存详情"
                      aria-label="已缓存详情"
                    ></span>
                  </span>
                </div>
              </div>
            </div>
          </template>
          <div class="match-hover-popover">
            <div class="popover-head">
              <n-tag size="tiny" :type="hoverSummary(match).isWin ? 'success' : 'error'" :bordered="false">
                {{ hoverSummary(match).isWin ? "胜" : "败" }}
              </n-tag>
              <span class="popover-mode">{{ hoverSummary(match).gameModel }}</span>
              <span class="popover-time">{{ hoverSummary(match).startTime }}</span>
            </div>
            <div class="popover-kda">
              KDA <strong>{{ hoverSummary(match).kda }}</strong>
              <span class="popover-ratio">({{ hoverSummary(match).kdaRatio }})</span>
            </div>
            <div class="popover-hint">点击在右侧查看 10 人详情</div>
          </div>
        </n-popover>
      </n-list-item>
    </n-list>
  </div>
</template>

<style scoped>
.match-history-list {
  flex: 0 0 clamp(210px, 19vw, 280px);
  width: clamp(210px, 19vw, 280px);
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 4px;
}

.match-history-list :deep(.n-list) {
  background: transparent;
}

.match-history-list :deep(.n-list-item) {
  width: 100%;
  padding: 7px 8px 7px 10px;
  cursor: pointer;
  border-left: 3px solid transparent;
  border-radius: 0 var(--radius-xs) var(--radius-xs) 0;
  transition: background-color 120ms ease-out, border-color 120ms ease-out;
}

.match-history-list :deep(.n-list-item:hover) {
  background: var(--surface-subtle);
}

.match-history-list :deep(.n-list-item__main) {
  min-width: 0;
}

.match-history-list :deep(.selected) {
  background: var(--surface-hover);
  border-left-color: var(--color-win);
}

.match-history-list :deep(.selected.loss) {
  border-left-color: var(--color-loss);
}

.match-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.match-avatar {
  flex: 0 0 auto;
  display: block;
  border-radius: var(--radius-sm);
}

.match-row-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
}

.match-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.match-kda-tag {
  flex: 1 1 auto;
  justify-content: center;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.match-score-tag {
  flex: 0 0 48px;
  justify-content: center;
  cursor: default !important;
  font-variant-numeric: tabular-nums;
}

.match-score-inner {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.match-history-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  font-size: var(--text-xs);
  line-height: 15px;
  color: var(--text-muted);
}

.match-meta-time {
  flex: 0 0 auto;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.match-history-meta-game {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.match-cached-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-win);
}

.match-hover-popover {
  min-width: 184px;
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.popover-head {
  display: flex;
  align-items: center;
  gap: 6px;
}

.popover-mode {
  font-weight: 600;
}

.popover-time {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.popover-kda {
  margin-top: 6px;
  font-variant-numeric: tabular-nums;
}

.popover-ratio {
  margin-left: 4px;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.popover-hint {
  margin-top: 4px;
  font-size: var(--text-xs);
  color: var(--text-muted);
}
@media (max-width: 1199px) {
  .match-clock { display: none; }
  .match-history-meta { gap: 4px; }
  .match-history-list :deep(.n-list-item) { padding-inline: 6px; }
}
</style>
