<script setup lang="ts">
import { computed, ref } from "vue";

const props = defineProps<{ axis: string; labels: string[]; rows: number[][] }>();
const index = ref(0);
const current = computed(() => props.rows[index.value] ?? props.rows[0]);
</script>

<template>
  <div class="growth">
    <label>
      {{ axis }} {{ current[0] }}
      <input type="range" min="0" :max="rows.length - 1" v-model.number="index"
        :aria-valuetext="axis + ' ' + current[0]">
    </label>
    <dl>
      <div v-for="(name, col) in labels" :key="name">
        <dt>{{ name }}</dt>
        <dd>{{ current[col + 1] }}</dd>
        <meter :aria-label="name" min="0" :max="Math.max(1, ...rows.map(row => row[col + 1]))"
          :value="current[col + 1]"/>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.growth { background: var(--vp-c-bg-soft); padding: 18px; margin: 20px 0; }
label { display: flex; align-items: center; gap: 18px; font-weight: bold; }
input { flex: 1; min-width: 0; accent-color: var(--vp-c-brand-1); }
dl { display: grid; grid-template-columns: repeat(auto-fit,minmax(92px,1fr)); gap: 14px; margin-top: 14px; }
dt { color: var(--vp-c-text-2); font-size: 14px; }
dd { font: 20px var(--vp-font-family-mono); }
meter { width: 100%; }
meter::-webkit-meter-optimum-value { background: var(--vp-c-brand-1); }
</style>
