<script setup lang="ts">
import { assetPlaceholder } from "@/utils/assetUrl";
import {
    NDrawerContent,
    NAvatar,
    NTag,
    NList,
    NListItem,
    NButton,
} from "naive-ui";
import { SumDetail } from "@/queryMatch/utils/MatchDetail";
import { getspellImgUrl, gerNoneImg } from "@/lcu/utils";

const { personalDetails, searchSummoner } = defineProps<{
    personalDetails: SumDetail;
    searchSummoner: () => void;
}>();

const getImgUrl = (rune: number) => {
    if (rune === 0) {
        return gerNoneImg();
    }
    return new URL(`/src/assets/runes/${rune}.png`, import.meta.url).href;
};

</script>

<template>
    <n-drawer-content body-content-style="padding:12px">
        <div class="flex w-full gap-x-3">
            <!--              头像-->
            <n-avatar
                :bordered="false"
                :size="50"
                :src="personalDetails.champImgUrl"
                :fallback-src="assetPlaceholder"
                style="display: block"
            />
            <div class="flex-grow flex flex-col" style="gap: 6px 0">
                <n-tag
                    class="w-full justify-center text-ss"
                    :bordered="false"
                    type="success"
                    size="small"
                    >{{ personalDetails.name }}
                </n-tag>
                <div class="flex justify-between">
                    <span class="flex gap-x-2">
                        <img
                            class="itemClassSecond"
                            :src="getspellImgUrl(personalDetails.spell1Id)"
                        />
                        <img
                            class="itemClassSecond"
                            :src="getspellImgUrl(personalDetails.spell2Id)"
                        />
                    </span>
                    <span class="flex gap-x-2">
                        <n-tag :bordered="false" size="small" type="warning"
                            >Lv {{ personalDetails.champLevel }}</n-tag
                        >
                        <n-tag :bordered="false" size="small" type="warning">{{
                            personalDetails.kda
                        }}</n-tag>
                    </span>
                </div>
            </div>
        </div>

        <!--    符文-->
        <div
            class="rune-box"
        >
            <img
                v-for="runeIndex in personalDetails.runesList"
                :src="getImgUrl(runeIndex)"
                alt=""
                class="runImg"
            />
        </div>

        <!--    其他数据-->
        <n-list style="margin-top: 7px" :show-divider="false">
            <n-list-item
                style="padding: 5px 0"
                v-for="item in personalDetails.listItemData"
            >
                <div class="stat-row">
                    <span class="stat-label">{{ item[0] }}</span>
                    <span class="stat-value">{{ item[1] }}</span>
                </div>
            </n-list-item>
        </n-list>
        <div class="mt-2 flex justify-between">
            <n-button type="success" :bordered="false" @click="searchSummoner">
                查看详细信息
            </n-button>

        </div>
    </n-drawer-content>
</template>

<style scoped>
.runImg {
    width: 30px;
}

.itemClassSecond {
    width: 22px;
    height: 22px;
    border-radius: var(--radius-xs);
}

.rune-box {
    display: flex;
    justify-content: space-between;
    margin: 12px 0;
    padding: 6px;
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface-subtle);
}

.stat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    border-radius: var(--radius-xs);
    background: var(--surface-subtle);
    font-size: var(--text-sm);
}

.stat-label {
    color: var(--text-secondary);
}

.stat-value {
    color: var(--text-primary);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
}
</style>
