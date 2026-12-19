<script setup lang="ts">
withDefaults(
	defineProps<{
		compact?: boolean;
	}>(),
	{
		compact: false,
	},
);
</script>

<template>
	<div class="brand-lockup" :class="{ compact }" aria-label="本地试验台">
		<img
			class="brand-mark"
			src="@/assets/icon/local-test-lab-mark.svg"
			alt="本地试验台图标"
			draggable="false"
		/>
		<div class="brand-copy">
			<div class="brand-name">本地试验台</div>
			<div v-if="!compact" class="brand-caption">LOCAL TEST LAB</div>
		</div>
	</div>
</template>

<style scoped>
.brand-lockup {
	display: inline-flex;
	align-items: center;
	gap: 8px;
	min-width: max-content;
	user-select: none;
}

.brand-mark {
	width: 34px;
	height: 34px;
	flex: 0 0 auto;
}

.brand-copy {
	display: flex;
	flex-direction: column;
	gap: 2px;
	line-height: 1;
}

.brand-name {
	color: var(--text-primary);
	font-size: 14px;
	font-weight: 700;
	letter-spacing: 0.02em;
}

.brand-caption {
	color: var(--text-muted);
	font-size: 10px;
	font-weight: 600;
	letter-spacing: 0.12em;
}

.brand-lockup.compact .brand-mark {
	width: 28px;
	height: 28px;
}

.brand-lockup.compact .brand-name {
	font-size: 13px;
}
</style>
