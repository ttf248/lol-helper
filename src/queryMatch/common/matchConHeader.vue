<script setup lang="ts">
import { RecentMatchWindow } from "@/background/utils/creatWindow";
defineProps<{titleList:string[]; selected:number; won:boolean; gameId?:number}>();
const emit = defineEmits<{select:[index:number]}>();
const metrics = ["输出","承伤","经济","视野","补刀"];
</script>
<template>
    <header class="overview">
        <div class="metadata"><strong>{{ titleList[2] }}</strong> · {{ titleList[0] }} {{ titleList[1] }} · {{ titleList[3] }} 分钟
            <button v-if="gameId" @click="RecentMatchWindow.ensure(gameId)">全景分析视角 ↗</button>
        </div>
        <div class="score"><b class="ally">我方 · {{ won ? "胜利" : "失败" }} {{titleList[4]}}</b> / <b class="enemy">{{titleList[5]}} 对方 · {{ won ? "失败" : "胜利" }}</b>
            <span>经济差 {{ Math.abs(Number(titleList[6])-Number(titleList[7])).toFixed(1) }} K</span>
        </div>
        <nav aria-label="对局指标"><button v-for="(metric,i) in metrics" :key="metric" :aria-pressed="selected === i" @click="emit('select',i)">{{metric}}</button></nav>
    </header>
</template>
<style scoped>
.overview {background:var(--surface-subtle);padding:8px 12px;border-radius:8px;display:grid;gap:4px;color:var(--text-primary);}
.metadata button {float:right;color:var(--color-ally);} .ally {color:var(--color-ally);} .enemy {color:var(--color-enemy);}
.score span {margin-left:12px;color:var(--text-secondary);} nav {display:flex;gap:4px;}
nav button {padding:2px 9px;border-radius:12px;} nav button[aria-pressed=true] {background:var(--color-ally);color:var(--surface-card);}
</style>
