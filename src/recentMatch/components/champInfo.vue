<script setup lang="ts">
import { assetPlaceholder, assetUrl } from "@/utils/assetUrl";

import { computed } from "vue";
import {NAvatar, NTag,NAlert,NEllipsis,NPopover} from "naive-ui";
import {ChampInfoTypes, ChampTinyTypes} from "@/recentMatch/utils/queryTypes";

const {champInfoList,champTiny} = defineProps<{
champInfoList: ChampInfoTypes[],champTiny:ChampTinyTypes|null
}>()

const passive = computed(() => champInfoList.find(spell => spell.spellKey === "passive"));
const activeSpells = computed(() => champInfoList.filter(spell => ["q","w","e","r"].includes(spell.spellKey)));

const rules: Record<string, string> =   {
  fighter:'战士',
  tank:'坦克',
  mage:'法师',
  assassin:'刺客',
  marksman:'射手',
  support:'辅助',
}

const handleRole = (roleList:string[]) => {
  let roleStr = ''
  for (let i = 0; i < roleList.length; i++) {
    roleStr += `${rules[roleList[i]]} `
  }
  return roleStr
}


</script>

<template>
  <div v-if='champTiny === null'>
    数据正在加载中...
  </div>
  <div v-else class="flex flex-col items-start h-full justify-between">
    <div class="flex w-full justify-between">
      <div class="flex gap-2">
        <n-avatar
          :size="58"
          :src=champTiny.alias
          :fallback-src="assetPlaceholder"
        />
        <div class="flex flex-col items-start space-y-2">
          <n-tag :bordered="false">
            {{ champTiny.name }}
          </n-tag>
          <n-tag size="small">
            {{handleRole(champTiny.roles) }}
          </n-tag>
        </div>
      </div>
      <div v-if="passive" class="flex gap-2">
        <n-avatar
          :size="58"
          :src="assetUrl('ability', passive.abilityIconPath)"
          :fallback-src="assetPlaceholder"
        />
        <div class="flex flex-col items-start space-y-2">
          <n-popover style="max-width: 450px" trigger="hover" placement="bottom-start">
            <template #trigger>
              <n-tag :bordered="false">
                <n-ellipsis :tooltip="false" style="max-width: 122px">
                  {{ passive.name }}
                </n-ellipsis>
              </n-tag>
            </template>
            <span >
                  {{passive.description}}
            </span>
          </n-popover>

          <n-tag size="small">
            被动技能
          </n-tag>
        </div>
      </div>

      <div>
        <div class="flex flex-col items-start space-y-2">
          <n-tag :bordered="false" type="info">
            鼠标移动到技能名称
          </n-tag>
          <n-tag size="small">
            查看详情
          </n-tag>
        </div>
      </div>
    </div>

    <n-alert
    v-for="spell in activeSpells" :key="spell.spellKey"
      :show-icon="false" class="w-full" style="border-radius: 8px">
      <div class="grid grid-cols-4 border border-gray-300">
        <!-- 第一行 -->
        <div class="col-span-1">
          <div class="flex-col items-start space-y-1">
            <n-avatar
              :size="43"
              :src="assetUrl('ability', spell.abilityIconPath)"
              :fallback-src="assetPlaceholder"
          />
          <div>
              <n-popover style="max-width: 555px" trigger="hover" placement="bottom-start">
                <template #trigger>
                  <n-tag>
                    <n-ellipsis :tooltip="false" style="max-width: 122px">
                      {{ spell.spellKey.toUpperCase() }}•{{ spell.name }}
                    </n-ellipsis>
                  </n-tag>
              </template>
                <span >
                  {{spell.description}}
                </span>
              </n-popover>
            </div>
          </div>
        </div>
        <div class="col-span-3 p-2 pb-1.5 rounded bg-[#eeeeee]  dark:bg-[#404040]">
          <p class="p-0 m-0">
            技能冷却：{{ spell.cooldown }}
          </p>
          <p class="p-0 m-0">
            技能消耗：{{ spell.cost }}
          </p>
          <p class="p-0 m-0">
          释放范围：{{ spell.range }}
          </p>
        </div>
      </div>
    </n-alert>
  </div>

</template>
