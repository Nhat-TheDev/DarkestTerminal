<script setup lang="ts">
import { computed, ref } from "vue";

const props = defineProps<{ entries: { id: string; name: string; group?: string }[] }>();
const query = ref("");
const group = ref("");
const order = ref("");
const groups = computed(() => [...new Set(props.entries.map(row => row.group).filter(Boolean))]);
const results = computed(() => {
  const term = query.value.trim().toLowerCase();
  const rows = props.entries.filter(row => (!group.value || row.group === group.value) && row.name.toLowerCase().includes(term));
  if (order.value) rows.sort((a, b) => a.name.localeCompare(b.name, "en") * (order.value === "asc" ? 1 : -1));
  return rows;
});
</script>

<template>
  <section aria-label="Quick lookup" class="lookup">
    <div class="controls">
      <input type="search" aria-label="Find by name" placeholder="Find by name" v-model="query">
      <select v-if="groups.length" v-model="group" aria-label="Filter by group">
        <option value="">All groups</option>
        <option v-for="name in groups" :key="name">{{ name }}</option>
      </select>
      <select v-model="order" aria-label="Sort by name">
        <option value="">Game order</option>
        <option value="asc">A–Z</option>
        <option value="desc">Z–A</option>
      </select>
    </div>
    <p role="status">{{ results.length ? results.length + " entries" : "No matches. Try another name or group." }}</p>
    <div class="matches">
      <a v-for="row in results" :key="row.id" :href="'#entry-' + row.id">{{ row.name }}</a>
    </div>
  </section>
</template>

<style scoped>
.lookup { margin: 22px 0; padding: 16px; background: var(--vp-c-bg-soft); }
.controls, .matches { display: flex; flex-wrap: wrap; gap: 8px; }
input, select { background: var(--vp-c-bg); padding: 6px 12px; border: 1px solid var(--vp-c-divider); border-radius: 4px; }
input { min-width: 0; flex: 1 1 170px; }
select { cursor: pointer; appearance: auto; }
:focus-visible { outline: 2px solid var(--vp-c-brand-1); }
.matches { max-height: 17rem; overflow: auto; column-gap: 16px; }
.matches a { font-size: 14px; }
.lookup p { font-size: 13px; color: var(--vp-c-text-2); margin: 8px 0; }
</style>
