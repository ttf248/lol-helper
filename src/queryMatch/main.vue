<script setup lang="ts">
import {NMessageProvider, NConfigProvider, zhCN, darkTheme} from 'naive-ui'
import {themeOverrides} from "../main/utils/theme";
import QueryMatch from "./queryMatch.vue"

import { theme } from "@/utils/themeBus";
import { initLcuStatus } from "@/utils/lcuStatus";
void initLcuStatus();
</script>

<template>
  <n-config-provider
    :locale="zhCN"
    :theme-overrides="themeOverrides"
    :theme="theme === 'dark' ? darkTheme :null"
  >
    <n-message-provider :placement="'bottom'">
      <QueryMatch/>
    </n-message-provider>
  </n-config-provider>
</template>

