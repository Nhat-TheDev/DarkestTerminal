<script lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { withBase } from "vitepress";
import type { SearchEntry } from "../../../tools/wiki/catalog";
import { rankSearch } from "./search";

const rows = shallowRef<SearchEntry[]>([]);
const recent = ref<string[]>([]);
const failed = ref(false);
let loading: Promise<void> | undefined;
function load() {
  if (rows.value.length) return;
  failed.value = false;
  return loading ??= fetch(withBase("/lookup.json")).then(async response => {
    if (!response.ok) throw new Error();
    rows.value = await response.json();
  }).catch(() => { failed.value = true; }).finally(() => { loading = undefined; });
}
</script>

<script setup lang="ts">
const props = defineProps<{ home?: boolean }>();
const dialog = ref<HTMLDialogElement>();
const field = ref<HTMLInputElement>();
const query = ref("");
const category = ref("");
const active = ref(-1);
const historyRows = computed(() => recent.value.flatMap(url => rows.value.filter(row => row.url === url)));
const results = computed(() => {
  const groups = new Map<string, SearchEntry[]>();
  for (const row of rankSearch(rows.value, query.value)) {
    if (!groups.has(row.category)) groups.set(row.category, []);
    groups.get(row.category)!.push(row);
  }
  return groups;
});
const sections = computed(() => {
  if (!query.value.trim()) return historyRows.value.length ?
    [{ title: "Recently viewed", items: historyRows.value, count: historyRows.value.length }] : [];
  return [...results.value].filter(([title]) => !category.value || title === category.value)
    .map(([title, entries]) => ({ title, items: category.value ? entries : entries.slice(0, 4), count: entries.length }));
});
const visible = computed(() => sections.value.flatMap(group => group.items));
watch(query, () => { category.value = ""; });
watch([query, category], () => {
  active.value = -1;
  dialog.value?.scrollTo(0, 0);
});
function saveRecent(url?: string) {
  recent.value = url ? [url, ...recent.value.filter(item => item !== url)].slice(0, 6) : [];
  try { localStorage.setItem("dt-wiki-recent", JSON.stringify(recent.value)); } catch {}
  if (url && dialog.value?.open) dialog.value.close();
}
async function open() {
  if (props.home) return document.dispatchEvent(new Event("wiki-search"));
  active.value = -1;
  dialog.value?.showModal();
  dialog.value?.scrollTo(0, 0);
  await nextTick();
  field.value?.focus();
  field.value?.select();
  load();
}
function navigate(e: KeyboardEvent) {
  if (e.isComposing || !["Enter", "ArrowUp", "ArrowDown", "Escape"].includes(e.key)) return;
  e.preventDefault();
  if (e.key === "Escape") return dialog.value?.close();
  const links = dialog.value?.querySelectorAll("a");
  if (!links?.length) return;
  if (e.key === "Enter") return links[Math.max(active.value, 0)]?.click();
  const step = e.key === "ArrowDown" ? 1 : -1;
  active.value = active.value < 0 ? (step > 0 ? 0 : links.length - 1) :
    (active.value + step + links.length) % links.length;
  links[active.value]?.scrollIntoView({ block: "nearest" });
}
function recordView(e: Event) {
  saveRecent((e as CustomEvent<string>).detail);
}
function shortcut(e: KeyboardEvent) {
  const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input, textarea, select"));
  if (e.isComposing || document.querySelector("dialog[open]")) return;
  if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") ||
    (!typing && e.key === "/" && !e.altKey && !e.ctrlKey && !e.metaKey)) {
    e.preventDefault();
    open();
  }
}
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem("dt-wiki-recent") || "[]");
    if (Array.isArray(saved)) recent.value = saved.slice(0, 6);
  } catch {}
  if (props.home) {
    if (recent.value.length) load();
    return;
  }
  document.addEventListener("wiki-search", open);
  document.addEventListener("wiki-view", recordView);
  document.addEventListener("keydown", shortcut);
});
onUnmounted(() => {
  document.removeEventListener("wiki-search", open);
  document.removeEventListener("wiki-view", recordView);
  document.removeEventListener("keydown", shortcut);
});
</script>

<template>
  <button class="search-trigger" :class="{ prominent: home }" @click="open" aria-label="Search the wiki" aria-haspopup="dialog">
    <span class="vpi-search" aria-hidden="true"></span>
    <span>{{ home ? "Search heroes, gear, enemies and effects" : "Search" }}</span>
    <kbd>{{ home ? "/" : "⌘ / Ctrl K" }}</kbd>
  </button>
  <nav v-if="home && historyRows.length" class="recent" aria-label="Recently viewed">
    <strong>Recently viewed</strong>
    <a v-for="item in historyRows.slice(0,3)" :key="item.url" :href="withBase(item.url)" @click="saveRecent(item.url)">{{ item.name }}</a>
    <button @click="saveRecent()">Clear history</button>
  </nav>
  <Teleport v-if="!home" to="body">
    <dialog ref="dialog" aria-label="Search the wiki" class="finder" @click.self="dialog?.close()">
      <div>
        <div class="controls">
          <input ref="field" type="search" v-model="query" @keydown="navigate" placeholder="Search the wiki" aria-label="Search the wiki"
            role="combobox" aria-controls="wiki-hits" :aria-expanded="!!sections.length" :aria-activedescendant="active >= 0 ? 'hit-' + active : undefined">
          <button @click="dialog?.close()">Close</button>
          <select v-if="results.size > 1" v-model="category" aria-label="Search category">
            <option value="">All categories</option>
            <option v-for="[title, items] in results" :key="title" :value="title">{{ title }} ({{ items.length }})</option>
          </select>
        </div>
        <p v-if="failed" role="alert">Search could not load. <button @click="load">Retry</button></p>
        <p v-else-if="!rows.length" role="status">Loading search…</p>
        <p v-else-if="!sections.length" role="status">{{ query.trim() ? "No matches. Try a shorter phrase." : "Try a hero, skill, item or effect." }}</p>
        <div id="wiki-hits" role="listbox" aria-label="Results">
          <section v-for="{title, items, count} in sections" :key="title" role="group" :aria-label="title">
            <h2>{{ title }} ({{ count }})</h2>
            <a v-for="item in items" :key="item.url" :href="withBase(item.url)" @click="saveRecent(item.url)"
              role="option" :id="'hit-' + visible.indexOf(item)" :aria-selected="visible[active] === item">
              <strong>{{ item.name }}</strong>
              <span v-if="item.summary !== item.name">{{ item.summary }}</span>
            </a>
            <button v-if="items.length < count" @click="category = title; field?.focus()">Show all {{ count }} in {{ title }}</button>
            <button v-else-if="category" @click="category = ''; field?.focus()">All categories</button>
          </section>
        </div>
        <button v-if="recent.length && !query.trim()" @click="saveRecent()">Clear history</button>
      </div>
    </dialog>
  </Teleport>
</template>
