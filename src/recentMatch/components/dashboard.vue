<script setup lang="ts">
import {
	NCheckbox,
	NTag,
	NIcon,
	NButton,
	NButtonGroup,
	NPopconfirm,
	NDivider,
	NProgress,
} from "naive-ui";
import {
	Bulb,
	CircleMinus,
	CircleX,
	Refresh,
} from "@vicons/tabler";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { readConfigSetting, saveConfigSetting } from "@/shared/services/config";
import { queryGameType } from "@/lcu/utils";
import type { TeamWinRateSummary } from "@/shared/domain/teamMetrics";
import type { ConfigSettingTypes } from "@/shared/types/config";
import { getCurrentWindow } from "@tauri-apps/api/window";
import BrandLockup from "@/components/BrandLockup.vue";
import { RecentMatchLoadingState } from "@/recentMatch/utils/queryTypes";

const { winCount, queueId, replayGameId, loadingState, historySourceLabels } = defineProps<{
	winCount: { friend: TeamWinRateSummary; enemy: TeamWinRateSummary };
	queueId: number; replayGameId: number | null;
	analysisLoading: boolean;
	loadingState: RecentMatchLoadingState;
	historySourceLabels: string[];
}>();
const emits = defineEmits<{ openNetwork: []; refresh: [] }>();
const config: ConfigSettingTypes = reactive(
	readConfigSetting(),
);

const isModalOpen = ref(false);
const comparison = computed(() => {
    const {friend, enemy} = winCount;
    if (friend.equalWeightWinRate === null || enemy.equalWeightWinRate === null) return {width: 50, label: "样本不足"};
    const total = friend.equalWeightWinRate + enemy.equalWeightWinRate;
    return { width: total ? friend.equalWeightWinRate / total * 100 : 50,
        label: friend.equalWeightWinRate === enemy.equalWeightWinRate ? "双方胜率持平" : friend.equalWeightWinRate > enemy.equalWeightWinRate ? "友方近期胜率较高" : "敌方近期胜率较高" };
});

const loadingPercent = computed(() => {
	if (loadingState.stage === "done") return 100;
	if (loadingState.total <= 0) return 0;
	return Math.min(
		99,
		Math.max(0, Math.round((loadingState.completed / loadingState.total) * 100)),
	);
});

onMounted(() => {
	if (!config.isGameInTips) {
		isModalOpen.value = true;
	}
	window.addEventListener("keydown", handleKeyDown);
});

onBeforeUnmount(() => {
	window.removeEventListener("keydown", handleKeyDown);
});

const handleMin = async () => {
	await getCurrentWindow().hide();
};

// Shift+Tab 全局监听是为了"对局内任意位置 Shift+Tab 收起面板"。但用户在
// 输入框里按 Shift+Tab 时同样会被劫持，导致无法把焦点移出输入框。
// 当焦点在 <input>/<textarea>/contentEditable 内时早返回，避免吞用户的
// 真实焦点操作。
const isEditableTarget = (target: EventTarget | null): boolean => {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
};

const handleKeyDown = (event: KeyboardEvent) => {
	if (isEditableTarget(event.target)) return;
	if (event.key === "Tab" && event.shiftKey) {
		event.preventDefault();
		handleMin();
	}
};
const handleClose = async () => {
	await getCurrentWindow().close();
};

const closeModalOutside = (event: MouseEvent) => {
	// Check if the clicked element is outside the modal
	const target = event.target;
	if (!(target instanceof HTMLElement)) return;
	if (!target.closest(".tips-modal-card")) {
		isModalOpen.value = false;
	}
};

const refresh = () => {
	emits("refresh");
};

const changeConfig = () => {
	saveConfigSetting({ ...readConfigSetting(), isGameInTips: config.isGameInTips });
};
</script>

<template>
	<header class="game-dashboard">
		<div data-tauri-drag-region class="dragDiv"></div>
		<div class="dashboard-primary">
			<BrandLockup compact />
			<div class="team-win-summary">
                <n-tag size="small">{{ replayGameId ? `离线复盘视角 · 对局 #${replayGameId}` : queryGameType(queueId) }}</n-tag>
                <div class="comparison" :title="comparison.label" :aria-label="comparison.label">
                    <div title="各玩家最近最多20场，按玩家等权平均">
                        近20场均胜率
                        <span class="ally">友 {{ winCount.friend.equalWeightWinRate?.toFixed(1) ?? "—" }}%</span>
                        <span class="enemy">敌 {{ winCount.enemy.equalWeightWinRate?.toFixed(1) ?? "—" }}%</span>
                    </div>
                    <div class="rate-bar"><i :style="{width: comparison.width + '%'}" /></div>
                </div>
				<n-tag
					class="dashboard-loading"
					:bordered="false"
					:type="loadingState.stage === 'error' ? 'error' : loadingState.stage === 'done' ? 'success' : 'warning'"
					:title="historySourceLabels.length ? `${loadingState.detail}\n接口：${historySourceLabels.join('、')}` : loadingState.detail"
				>
					{{ loadingState.message }}
					<span v-if="loadingState.total > 0">
						· {{ loadingState.completed }}/{{ loadingState.total }}
					</span>
				</n-tag>
			</div>
		</div>

		<div class="dashboard-actions">
			<n-button-group size="small">
				<n-button
					:focusable="false"
					aria-label="查看使用提示"
					@click="isModalOpen = true"
					class="dashboard-action-button"
					type="default"
				>
					<template #icon>
						<n-icon :size="20" :component="Bulb" />
					</template>
				</n-button>
				<n-button
					:focusable="false"
					aria-label="打开关系图"
					@click="emits('openNetwork')"
					class="dashboard-action-button"
					type="default"
				>
					关系图
				</n-button>
				<n-button
					:focusable="false"
					aria-label="刷新面板"
					@click="refresh"
					class="dashboard-action-button"
					type="default"
				>
					<template #icon>
						<n-icon :size="20" :component="Refresh" />
					</template>
				</n-button>

				<n-button
					aria-label="隐藏面板（Shift+Tab）"
					@click="handleMin"
					class="dashboard-action-button"
					type="default"
				>
					<template #icon>
						<n-icon :size="20" :component="CircleMinus" />
					</template>
				</n-button>
				<n-popconfirm @positive-click="handleClose" :show-icon="false">
					<template #trigger>
						<n-button
							aria-label="关闭面板"
							class="dashboard-action-button"
							type="default"
						>
							<template #icon>
								<n-icon :size="20" :component="CircleX" />
							</template>
						</n-button>
					</template>
					关闭此窗口 o.O?
				</n-popconfirm>
			</n-button-group>
		</div>
		<div
			v-if="loadingState.stage !== 'done'"
			class="absolute bottom-0 left-0 right-0 px-1"
			:title="loadingState.detail"
		>
			<n-progress
				type="line"
				:percentage="loadingPercent"
				:show-indicator="false"
				:height="3"
				:status="loadingState.stage === 'error' ? 'error' : 'success'"
			/>
		</div>
	</header>

	<!-- Modal -->
		<div
			v-if="isModalOpen"
			@click="closeModalOutside"
			class="tips-overlay fixed inset-0 bg-neutral-950 bg-opacity-40 flex items-center justify-center z-50"
		>
		<div
			class="tips-modal-card bg-white text-neutral-900 px-6 py-4 rounded shadow-md dark:bg-neutral-900 dark:text-neutral-200"
		>
			<!-- Modal content goes here -->
			<span class="text-xl">Tips</span>
			<p class="my-1 text-red-500">
				0：在游戏中显示，请将游戏窗口模式设置成【无边框】
			</p>
			<p class="my-1">1：近期疑似组队要求当前模式各成员最近4场加本局同队至少3次；历史同队关系单独标注，不代表本局正在组队</p>
			<p class="my-1">2：统计会区分匹配、排位、大乱斗和海克斯大乱斗模式</p>
			<p class="my-1">3：点击下方战绩标签，即可查看此局详细数据</p>
			<p class="my-1">4：点击英雄头像，可查看英雄信息</p>
			<p class="my-1">5：先展示最近 10 场摘要；近期窗口使用当前模式最近5局（含当前），排位包含单双排与灵活排位。数据不足时不作否定判断</p>

			<n-divider style="margin: 22px 0 20px 0" />

			<div class="mt-2 flex items-center justify-between">
				<p class="m-0">
					<n-checkbox
						v-model:checked="config.isGameInTips"
						@update:checked="changeConfig"
					>
						<span class="text-gray-400">不再自动弹出</span>
					</n-checkbox>
				</p>
			</div>
		</div>
	</div>

</template>

<style scoped>
.game-dashboard {
	display: flex;
	align-items: center;
	position: relative;
	min-width: 0;
	height: 40px;
	gap: 10px;
}

.dashboard-primary,
.dashboard-actions,
.team-win-summary,
.team-win-stat {
	display: flex;
	align-items: center;
}

.dashboard-primary {
	flex: 1 1 auto;
	min-width: 0;
	gap: 10px;
}

.team-win-summary {
	flex: 0 0 auto;
	gap: 8px;
}

.team-win-stat {
	flex-direction: row;
	align-items: center;
	gap: 4px;
}

.win-count-tag {
	justify-content: center;
	width: 80px;
	font-size: 13px;
	font-weight: 600;
}

.win-count-tag :deep(.n-tag__content) {
	font-size: 13px;
	font-weight: 600;
}

.dashboard-shortcut,
.dashboard-loading,
.dashboard-source,
.dashboard-hint {
	flex: 0 1 auto;
	min-width: 0;
	max-width: 220px;
	overflow: hidden;
	white-space: nowrap;
	text-overflow: ellipsis;
	cursor: default !important;
}

.dashboard-actions {
	flex: 0 0 auto;
	min-width: 0;
	justify-content: flex-end;
	gap: 8px;
}

.dashboard-hint {
	max-width: 250px;
}

.dashboard-action-button {
	padding: 10px;
}

.tips-overlay {
	padding: 16px;
}

.tips-modal-card {
	width: min(520px, calc(100vw - 32px));
	max-height: calc(100vh - 32px);
	overflow-y: auto;
}

@media (max-width: 1120px) {
	.dashboard-hint {
		display: none;
	}

	.dashboard-loading {
		max-width: 170px;
	}

	.dashboard-source {
		max-width: 210px;
	}
}
.game-dashboard { height:48px; } .comparison { font-size:12px; } .comparison span { margin:0 5px; } .ally { color:var(--color-ally); } .enemy { color:var(--color-enemy); } .rate-bar { height:4px; background:var(--color-enemy); } .rate-bar i { display:block; height:100%; background:var(--color-ally); }
@media (max-width: 1060px) {
  .comparison { display: none; }
  .team-win-summary { flex: 1; min-width: 0; overflow: hidden; }
}
@media (max-width: 800px) {
  .dashboard-loading { display: none; }
}
</style>
