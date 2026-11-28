<script setup lang="ts">
import {SummonerDetailInfo} from "@/queryMatch/utils/MatchDetail";
import {NGi, NGrid, NSpace,NTag,NScrollbar} from "naive-ui";
import MatchSumDetails from "@/queryMatch/common/matchSumDetails.vue";

const {teamOne,headerInfo,summonerId} = defineProps<{
  teamOne: SummonerDetailInfo[],
  headerInfo: string[],
  summonerId:number
}>()

const emits = defineEmits(['openDrawer'])
const showSumDetails = (summonerId:number,puuid:string) => {
  emits('openDrawer',summonerId,puuid)
}

</script>

<template>
  <div class="fighter-details">
    <n-grid class="fighter-header bg-neutral-100 rounded" :cols="4">
      <n-gi>
        <n-space vertical align="center">
          <span class="text-gray-400">对局日期</span>
          <span>{{ headerInfo[0] }}</span>
        </n-space>
      </n-gi>
      <n-gi>
        <n-space vertical align="center">
          <span class="text-gray-400">对局类型</span>
          <span>{{ headerInfo[2] }}</span>
        </n-space>
      </n-gi>
      <n-gi>
        <n-space vertical align="center">
          <span class="text-gray-400">开始时间</span>
          <span>{{ headerInfo[1] }}</span>
        </n-space>
      </n-gi>
      <n-gi>
        <n-space vertical align="center">
          <span class="text-gray-400">对局时长</span>
          <span>{{ headerInfo[3] }}分钟</span>
        </n-space>
      </n-gi>
    </n-grid>
    <n-scrollbar class="fighter-scroll">
      <n-space class="fighter-list" :size="[0,54.8]" justify="space-between">
        <div v-for="summoner in teamOne" :key="summoner.accountId" class="fighter-player">
          <n-space @click="showSumDetails(summoner.accountId,summoner.puuid)" vertical>
          <match-sum-details :summoner="summoner" :summoner-id="summonerId"/>
          <div class="flex justify-between">
            <n-tag style="width: 82px;justify-content: center;height: 26px;" type="success"
                   :bordered="false" size="small">输出：{{summoner.totalDamageDealtToChampions}}</n-tag>
            <n-tag style="width: 82px;justify-content: center;height: 26px;" type="error"
                   :bordered="false" size="small">承伤：{{summoner.totalDamageTaken}}</n-tag>
            <n-tag style="width: 82px;justify-content: center;height: 26px;" type="warning"
                   :bordered="false" size="small">金币：{{summoner.goldEarned}}</n-tag>
          </div>
          </n-space>
        </div>
      </n-space>
    </n-scrollbar>
  </div>

</template>

<style scoped>
.fighter-details {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.fighter-header {
  flex: 0 0 auto;
}

.fighter-scroll {
  flex: 1 1 auto;
  min-height: 0;
  margin-top: 17px;
  padding-right: 13px;
}

.fighter-list {
  width: 100%;
}

.fighter-player {
  width: 100%;
  min-width: 0;
}
</style>
