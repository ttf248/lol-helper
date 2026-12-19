<script setup lang="ts">
import { edgePath, nodePoint } from "@/shared/domain/analytics/trend";
import { computed, ref } from "vue";
import { NTag } from "naive-ui";
import type {
  RecentNetworkAnalysis,
  RecentNetworkEdge,
  RecentNetworkNode,
} from "@/shared/types/analysis";

const { analysis, onNodeClick, contextMode = "match" } = defineProps<{
  contextMode?: "history" | "match";
  analysis: RecentNetworkAnalysis | null;
  onNodeClick?: (node: RecentNetworkNode) => void;
}>();

const nodePositions = computed(() => {
  const result = new Map<string, ReturnType<typeof nodePoint>>();
  for (const team of ["friend", "enemy"]) {
    const nodes = (analysis?.nodes ?? [])
      .filter((n) => n.team === team)
      .sort((a, b) => a.teamIndex - b.teamIndex);
    nodes.forEach((n, i) => result.set(n.puuid, nodePoint(i, nodes.length, team === "friend")));
  }
  return result;
});

const positionOf = (puuid: string) =>
  nodePositions.value.get(puuid) || { x: 0, y: 0, index: 0 };

const nodeOf = (puuid: string): RecentNetworkNode | undefined =>
  analysis?.nodes.find((node) => node.puuid === puuid);

const edgeColor = (edge: RecentNetworkEdge) => {
  if (edge.sameTeamGames > edge.opposedGames) return "var(--color-win)";
  if (edge.opposedGames > edge.sameTeamGames) return "var(--color-loss)";
  return "var(--text-muted)";
};

const edgeWidth = (edge: RecentNetworkEdge) =>
  Math.min(6, 1 + edge.sharedGames / 4);

const hoveredNode = ref("");
const hoveredEdge = ref<RecentNetworkEdge | null>(null);
const opacity = (edge: RecentNetworkEdge) =>
  hoveredEdge.value
    ? hoveredEdge.value === edge
      ? 0.92
      : 0.12
    : hoveredNode.value
      ? [edge.source, edge.target].includes(hoveredNode.value)
        ? 0.92
        : 0.12
      : 0.42;

const nodeDescription = (node: RecentNetworkNode) => {
  const edges = analysis?.edges.filter((e) => [e.source, e.target].includes(node.puuid)) || [];
  return `${node.summonerName} · 同队 ${edges.reduce((n, e) => n + e.sameTeamGames, 0)} 场 · 交手 ${edges.reduce((n, e) => n + e.opposedGames, 0)} 场`;
};

const sortedEdges = computed(() =>
  [...(analysis?.edges || [])].sort(
    (left, right) => right.sharedGames - left.sharedGames,
  ),
);

const displayName = (name: string) =>
  name.length > 8 ? `${name.slice(0, 8)}…` : name;

const edgeDescription = (edge: RecentNetworkEdge) => {
  const source = nodeOf(edge.source)?.summonerName || "玩家";
  const target = nodeOf(edge.target)?.summonerName || "玩家";
  if (edge.sameTeamGames >= edge.opposedGames) {
    return `${source} + ${target}：同队 ${edge.sameTeamGames} 场 · 胜率 ${edge.sameTeamGames ? ((100 * edge.sameTeamWins) / edge.sameTeamGames).toFixed(1) : "—"}%`;
  }
  return `${source} ↔ ${target}：对手 ${edge.opposedGames} 场`;
};
</script>

<template>
  <div class="network-wrap">
    <div class="network-head">
      <span class="network-title">历史对局关系图</span>
      <span class="network-meta">覆盖 {{ analysis?.availableGames || 0 }} 个去重对局</span>
    </div>

    <div v-if="analysis && analysis.nodes.length" class="network-canvas-card">
      <svg viewBox="0 0 1050 320" width="100%" role="img" aria-label="历史对局关系图">
        <path
          fill="none"
          v-for="edge in sortedEdges"
          :key="`${edge.source}-${edge.target}`"
          :d="edgePath(positionOf(edge.source), positionOf(edge.target))"
          @mouseenter="hoveredEdge = edge"
          @mouseleave="hoveredEdge = null"
          :stroke="edgeColor(edge)"
          :stroke-width="edgeWidth(edge)"
          stroke-linecap="round"
          :opacity="opacity(edge)"
        >
          <title>{{ edgeDescription(edge) }}</title>
        </path>
        <g
          v-for="node in analysis.nodes"
          :key="node.puuid"
          :class="{ 'cursor-pointer': !!onNodeClick }"
          @mouseenter="hoveredNode = node.puuid"
          @mouseleave="hoveredNode = ''"
          @click="onNodeClick?.(node)"
        >
          <title>{{ nodeDescription(node) }}</title>
          <circle
            :cx="positionOf(node.puuid).x"
            :cy="positionOf(node.puuid).y"
            r="18"
            :fill="node.team === 'friend' ? 'var(--color-ally)' : 'var(--color-enemy)'"
            opacity="0.92"
          />
          <text
            :x="positionOf(node.puuid).x"
            :y="positionOf(node.puuid).y + 4"
            text-anchor="middle"
            fill="#ffffff"
            font-size="11"
            font-weight="600"
            pointer-events="none"
          >
            {{ node.teamIndex + 1 }}
          </text>
          <text
            :x="positionOf(node.puuid).x"
            :y="positionOf(node.puuid).y + (node.team === 'friend' ? -28 : 36)"
            text-anchor="middle"
            fill="currentColor"
            font-size="11"
            pointer-events="none"
          >
            {{ displayName(node.summonerName) }}
          </text>
        </g>
        <text x="8" y="18" fill="var(--color-ally)" font-size="11" font-weight="600">
          {{ contextMode === "history" ? "常玩队友" : "友方" }}
        </text>
        <text x="8" y="314" fill="var(--color-enemy)" font-size="11" font-weight="600">
          {{ contextMode === "history" ? "常见对手" : "敌方" }}
        </text>
      </svg>

      <div class="network-legend">
        <span><span class="legend-dot legend-dot--win" />历史同队</span>
        <span><span class="legend-dot legend-dot--loss" />历史对手</span>
        <span>线条越粗代表共同对局越多</span>
      </div>

      <div v-if="sortedEdges.length" class="edge-list">
        <div
          v-for="edge in sortedEdges.slice(0, 12)"
          :key="`detail-${edge.source}-${edge.target}`"
          class="edge-row"
        >
          <span class="edge-names">
            {{ nodeOf(edge.source)?.summonerName }} ↔ {{ nodeOf(edge.target)?.summonerName }}
          </span>
          <span class="edge-stat">
            同队 {{ edge.sameTeamGames }} 场 · 交手 {{ edge.opposedGames }} 场
          </span>
        </div>
      </div>
      <div v-else class="network-empty">暂无足够的共同历史对局。</div>
    </div>
    <div v-else class="network-empty">历史关系数据尚未完成。</div>

    <div class="network-tags">
      <n-tag size="small" :bordered="false" type="info">同队关系仅为历史同队推断</n-tag>
      <n-tag size="small" :bordered="false" type="warning">不等同于官方组队 ID</n-tag>
    </div>
  </div>
</template>

<style scoped>
.network-wrap {
  font-size: var(--text-xs);
  color: var(--text-primary);
}

.network-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.network-title {
  font-weight: 600;
  font-size: var(--text-sm);
}

.network-meta {
  color: var(--text-muted);
}

.network-canvas-card {
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  padding: 10px;
}

.network-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--text-secondary);
  margin: 6px 0 8px;
}

.network-legend > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.legend-dot--win {
  background: var(--color-win);
}

.legend-dot--loss {
  background: var(--color-loss);
}

.edge-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 12px;
}

.edge-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.edge-names {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.edge-stat {
  flex: 0 0 auto;
  color: var(--text-muted);
}

.network-empty {
  color: var(--text-muted);
  text-align: center;
  padding: 16px 0;
}

.network-tags {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
</style>
