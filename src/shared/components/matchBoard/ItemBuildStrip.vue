<script setup lang="ts">
import { computed } from "vue";
import { assetPlaceholder } from "@/utils/assetUrl";
import { getItemImgUrl } from "@/lcu/utils";

const props = withDefaults(
  defineProps<{
    items: readonly number[];
    size?: number;
  }>(),
  { size: 24 },
);

const slots = computed(() =>
  Array.from({ length: 7 }, (_, index) => Number(props.items[index] || 0)),
);

const onError = (event: Event) => {
  const img = event.target as HTMLImageElement | null;
  if (img && img.src !== assetPlaceholder) {
    img.src = assetPlaceholder;
  }
};
</script>

<template>
  <div class="item-build-strip" :style="{ '--slot-size': `${size}px` }">
    <template v-for="(itemId, idx) in slots" :key="`${idx}-${itemId}`">
      <img
        v-if="itemId > 0"
        class="item-slot"
        :class="{ 'item-slot--trinket': idx === 6 }"
        :src="getItemImgUrl(itemId)"
        loading="lazy"
        alt=""
        @error="onError"
      />
      <span
        v-else
        class="item-slot item-slot--empty"
        :class="{ 'item-slot--trinket': idx === 6 }"
        aria-hidden="true"
      ></span>
    </template>
  </div>
</template>

<style scoped>
.item-build-strip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.item-slot {
  width: var(--slot-size);
  height: var(--slot-size);
  flex: 0 0 var(--slot-size);
  border-radius: var(--radius-xs);
  display: block;
}

.item-slot--empty {
  background: var(--surface-subtle);
  border: 1px solid var(--border-subtle);
  box-sizing: border-box;
}

.item-slot--trinket {
  margin-left: 4px;
  border-radius: 50%;
}
</style>
