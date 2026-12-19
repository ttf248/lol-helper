<script setup lang="ts">
import SharedRecentNetworkGraph from "@/shared/components/RecentNetworkGraph.vue";
import type { RecentNetworkAnalysis, RecentNetworkNode } from "@/shared/types/analysis";

const props = defineProps<{
  contextMode?: "history" | "match";
  analysis: RecentNetworkAnalysis | null;
  onNodeClick?: (node: RecentNetworkNode) => void;
}>();
</script>

<template>
  <SharedRecentNetworkGraph v-bind="props" />
</template>
