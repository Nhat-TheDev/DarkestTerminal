<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";

import { useData } from "vitepress";
import Compare from "./Compare.vue";
import type { RecordRow } from "../../../tools/wiki/catalog";

type Entry = Omit<RecordRow, "body"> & { keywords: string };
const props = defineProps<{ entries: Entry[]; category: string; filters: string[]; canCompare?: boolean }>();
const { site } = useData();
const heroes = props.category === "Heroes";
const monsters = props.category === "Monsters";
const spoilers = ref(false);
const available = computed(() => props.entries.filter(row => spoilers.value || !row.spoiler));
const query = ref("");
const selected = ref<string[]>(props.filters.map(() => ""));
const order = ref("");
const compared = ref<string[]>([]);
const compact = ref(false);
const grouped = ref(true);

const top = ref<HTMLElement>();
let pathname = "";
const pageSize = 30;
const longList = props.entries.length > pageSize;
const limit = ref(Infinity);
const letter = ref("");
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const pendingBoss = ref(false);
const opened = ref<string[]>([]);
const copied = ref("");
const search = ref<HTMLInputElement>();
const filtersOpen = ref(false);
const letters = computed(() => new Set(available.value.map(row => row.name[0]?.toUpperCase())));
const displayed = computed(() => groups.value.slice(0, limit.value));
const hasFilters = computed(() => !!(query.value || selected.value.some(Boolean) || order.value || letter.value || pendingBoss.value));
function backToFilters() {
  top.value?.scrollIntoView();
  search.value?.focus({ preventScroll: true });
}
function toggleBoss() {
  if (pendingBoss.value && spoilers.value) {
    pendingBoss.value = false;
    selected.value[0] = "Boss";
  } else if (!spoilers.value) {
    selected.value = selected.value.map((tag, i) => options.value[i]?.includes(tag) ? tag : "");
  }
}
function updateOpen(event: Event, id: string) {
  if (location.pathname !== pathname) return;
  const details = event.currentTarget as HTMLDetailsElement;
  if (!details.isConnected || details.open === opened.value.includes(id)) return;
  const url = new URL(location.href);
  if (details.open) {
    opened.value.push(id);
    url.hash = "entry-" + id;
    const row = props.entries.find(item => item.id === id);
    const link = row?.url ?? "/" + pathname.slice(site.value.base.length) + url.hash;
    document.dispatchEvent(new CustomEvent("wiki-view", { detail: link }));
  } else {
    opened.value = opened.value.filter(item => item !== id);
    if (url.hash === "#entry-" + id) url.hash = "";
  }
  history.replaceState(history.state, "", url);
}
async function copyLink(id: string) {
  const url = new URL(location.href);
  url.hash = "entry-" + id;
  url.searchParams.delete("open");
  try {
    await navigator.clipboard.writeText(url.href);
    copied.value = id;
    setTimeout(() => { if (copied.value === id) copied.value = ""; }, 2000);
  } catch {
    window.prompt("Copy this link", url.href);
  }
}
function showEntry(id: string) {
  const index = groups.value.findIndex(family => family.some(row => row.id === id));
  if (index < 0) return;
  limit.value = Math.max(limit.value, Math.ceil((index + 1) / pageSize) * pageSize);
  const key = groups.value[index][0].id;
  if (!opened.value.includes(key)) opened.value.push(key);
}

function facet(row: Entry, i: number) {
  const tags = row.tags ?? [];
  return heroes && i === 0 ? tags.filter((_, j) => j !== 1) : tags.slice(i, i + 1);
}
const options = computed(() => props.filters.map((_, i) => {
  const values = new Set(available.value.flatMap(row => facet(row, i)));
  return [...values].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}));
const matches = computed(() => {
  if (pendingBoss.value) return [];
  const terms = query.value.toLowerCase().trim().split(/\s+/);
  const rows = available.value.filter(row => {
    if (letter.value && !row.name.toUpperCase().startsWith(letter.value)) return false;
    const haystack = [row.name, row.summary, row.keywords, ...row.tags ?? []].join(" ").toLowerCase();
    return terms.every(word => haystack.includes(word)) && selected.value.every((tag, i) =>
      !tag || facet(row, i).includes(tag));
  });
  if (order.value) rows.sort((a,b) => a.name.localeCompare(b.name, "en") * (order.value === "asc" ? 1 : -1));
  return rows;
});
const groups = computed(() => {
  const map = new Map<string, Entry[]>();
  for (const row of matches.value) {
    const key = grouped.value && row.family || row.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(row);
  }
  return Array.from(map.values());
});
const comparison = computed(() => available.value.filter(row => compared.value.includes(row.id)));
function clear() {
  pendingBoss.value = false;
  query.value = order.value = letter.value = "";
  selected.value = props.filters.map(() => "");
}
function restore() {
  if (location.pathname !== pathname) return;
  const params = new URLSearchParams(location.search);
  pendingBoss.value = monsters && !spoilers.value && params.get("f0") === "Boss";
  letter.value = alphabet.includes(params.get("letter") ?? "") ? params.get("letter")! : "";
  query.value = params.get("q") || "";
  selected.value = options.value.map((list, i) => {
    const value = params.get("f" + i) || "";
    return list.includes(value) ? value : "";
  });
  const sort = params.get("sort");
  order.value = sort === "asc" || sort === "desc" ? sort : "";
  if (props.canCompare) compared.value = available.value.filter(row => params.getAll("compare").includes(row.id)).slice(0,3).map(row => row.id);
  compact.value = params.has("compact");
  grouped.value = !params.has("separate");
  const count = Number(params.get("show"));
  limit.value = Number.isInteger(count) && count >= pageSize ? Math.min(count, Math.max(pageSize, props.entries.length)) : pageSize;
  opened.value = [];
  for (const id of params.getAll("open")) showEntry(id);
  if (history.state?.scrollPosition && location.hash.startsWith("#entry-")) showEntry(location.hash.slice(7));
  else reveal();
}
async function reveal() {
  await nextTick();
  const id = location.hash.slice(1);
  if (!id || !top.value || location.pathname !== pathname) return;
  if (props.category === "Skills" && !document.getElementById(id)) {
    const hero = props.entries.find(row => row.url?.startsWith("/heroes/" + id + ".html#"));
    if (hero) {
      clear();
      selected.value[0] = hero.tags![0];
      top.value.scrollIntoView();
      return;
    }
  }
  if (id.startsWith("entry-")) {
    const entry = id.slice(6);
    if (props.entries.some(row => row.id === entry) && !matches.value.some(row => row.id === entry)) clear();
    showEntry(entry);
    await nextTick();
  } else if (!document.getElementById(id) && props.category === "Abilities and Memory") {
    limit.value = props.entries.length;
    await nextTick();
  }
  const target = document.getElementById(id);
  if (!target) return;
  for (let node = target.closest("details"); node; node = node.parentElement?.closest("details") ?? null) node.open = true;
  // VitePress schedules its own anchor scroll before nested details have opened.
  requestAnimationFrame(() => {
    if (target.isConnected && location.hash === "#" + id) {
      (target.closest(".record, .ranks article") ?? target).scrollIntoView();
    }
  });
}
onMounted(() => {
  pathname = location.pathname;
  restore();
  window.addEventListener("popstate", restore);
  window.addEventListener("hashchange", reveal);
  watch([query, selected, order, letter, grouped], () => {
    limit.value = pageSize;
  }, { deep: true, flush: "sync" });
  watch([query, selected, order, compared, compact, grouped, letter, limit, opened, pendingBoss], () => {
    if (location.pathname !== pathname) return;
    const url = new URL(location.href);
    const params = url.searchParams;
    function set(key: string, value?: string) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    set("q", query.value);
    set("sort", order.value);
    set("letter", letter.value);
    set("show", limit.value > pageSize ? String(limit.value) : "");
    params.delete("open");
    opened.value.forEach(id => {
      if (matches.value.some(row => row.id === id)) params.append("open", id);
    });
    set("compact", compact.value ? "1" : "");
    set("separate", grouped.value ? "" : "1");
    props.filters.forEach((_, i) => set("f" + i, selected.value[i]));
    if (pendingBoss.value) params.set("f0", "Boss");
    params.delete("compare");
    compared.value.forEach(id => params.append("compare", id));
    if (url.hash.startsWith("#entry-") && !matches.value.some(row => "#entry-" + row.id === url.hash)) url.hash = "";
    history.replaceState(history.state, "", url);
  }, { deep: true });
});
onUnmounted(() => {
  window.removeEventListener("popstate", restore);
  window.removeEventListener("hashchange", reveal);
});
</script>

<template>
  <section ref="top" class="lookup" :class="{ lengthy: longList, selecting: comparison.length }" :aria-label="category">
    <label v-if="monsters"><input type="checkbox" v-model="spoilers" @change="toggleBoss"> Include boss tiers (spoilers)</label>
    <div class="filter-bar">
      <input ref="search" @input="top?.scrollIntoView()" type="search" :aria-label="'Filter ' + category" :placeholder="'Filter ' + available.length + ' ' + category.split(' and ')[0].toLowerCase()" v-model="query">
      <button :aria-expanded="filtersOpen" @click="filtersOpen = !filtersOpen; top?.scrollIntoView()">{{ filtersOpen ? "Done" : "Filters" }}</button>
      <button v-if="longList" class="filter-jump" @click="backToFilters">Filters</button>
      <button v-if="hasFilters" @click="clear(); backToFilters()">Clear filters</button>
    </div>
    <div class="filter-options" :class="{ expanded: filtersOpen }">
      <div class="controls">
        <select v-for="(label, i) in filters" :key="label" v-model="selected[i]" :aria-label="label">
          <option value="">{{ label }} (all)</option>
          <option v-for="value in options[i]" :key="value">{{ value }}</option>
        </select>
        <select v-model="order" aria-label="Sort by name">
          <option value="">Game order</option><option value="asc">A–Z</option><option value="desc">Z–A</option>
        </select>
      </div>
      <div v-if="longList" class="alphabet" role="group" aria-label="First letter">
        <button v-for="char in alphabet" :key="char" :disabled="!letters.has(char)" :aria-pressed="letter === char"
          @click="letter = letter === char ? '' : char">{{ char }}</button>
      </div>
    </div>
    <div class="tools">
      <span role="status">{{ matches.length }} of {{ available.length }} entries<template v-if="grouped && groups.length !== matches.length"> / {{ groups.length }} groups</template></span>
      <label v-if="entries.some(row => row.family)"><input type="checkbox" v-model="grouped"> Group ranks</label>
      <label v-if="!heroes"><input type="checkbox" v-model="compact"> Compact</label>
    </div>
    <Compare v-if="canCompare" :category="category" :rows="comparison" @clear="compared = []" @remove="id => compared = compared.filter(item => item !== id)" />
    <p v-if="pendingBoss" role="status">This link filters boss encounters. Enable boss tiers above to reveal them.</p>
    <p v-else-if="!matches.length">No matches. Try another name, effect or filter.</p>
    <div :class="{ roster: heroes, creatures: monsters }">
      <div v-for="family in displayed" :key="family[0].id" class="family">
        <details v-if="family.length > 1" class="ranks" :open="opened.includes(family[0].id)" @toggle="updateOpen($event, family[0].id)">
          <summary>
            <strong>{{ family[0].name }} ({{ family.length }} ranks)</strong>
            <span class="traits" :data-tone="family[0].tags?.[0]">{{ family[0].tags?.join(" / ") }}</span>
            <span v-if="!compact" class="description">{{ family[0].summary }}</span>
          </summary>
          <article v-for="row in family" :key="row.id">
            <slot :name="'row-' + row.id" />
            <button @click="copyLink(row.id)" aria-live="polite">{{ copied === row.id ? "Copied" : "Copy link" }}</button>
          </article>
        </details>
        <article v-else v-for="row in family" :key="row.id">
          <template v-if="heroes || monsters">
            <slot :name="'row-' + row.id" />
            <div v-if="monsters" class="traits" :data-tone="row.tags?.includes('Cursed') ? 'Cursed' : row.tags?.[0]">{{ row.tags?.join(" / ") }}</div>
            <div v-if="monsters && !compact">{{ row.summary }}</div>
          </template>
          <details v-else class="record" :open="opened.includes(row.id)" @toggle="updateOpen($event, row.id)">
            <summary>
              <strong>{{ row.name }}</strong>
              <span class="traits" :data-tone="row.tags?.includes('Cursed') ? 'Cursed' : row.tags?.[0]">{{ row.tags?.join(" / ") }}</span>
              <span v-if="!compact" class="description">{{ row.summary }}</span>
            </summary>
            <slot :name="'row-' + row.id" />
            <button @click="copyLink(row.id)" aria-live="polite">{{ copied === row.id ? "Copied" : "Copy link" }}</button>
          </details>
          <label v-if="canCompare"><input type="checkbox" v-model="compared" :value="row.id" :disabled="compared.length >= 3 && !compared.includes(row.id)"> Compare<span class="visually-hidden"> {{ row.name }}</span></label>
        </article>
      </div>
    </div>
    <div v-if="longList" class="tools">
      <button v-if="limit < groups.length" @click="limit += pageSize">Load more ({{ groups.length - limit }} remaining)</button>
      <button @click="backToFilters">Back to filters</button>
    </div>
  </section>
</template>
