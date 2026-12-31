<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { RecordRow } from "../../../tools/wiki/catalog";

const props = defineProps<{ rows: Omit<RecordRow, "body">[]; category: string }>();
const emit = defineEmits<{ remove: [id: string]; clear: [] }>();
const dialog = ref<HTMLDialogElement>();
const fields = computed(() => [...new Set(props.rows.flatMap(row => Object.keys(row.attributes ?? {})))]);
function leading(field: string, value: unknown) {
  if (typeof value !== "number" || props.category !== "Heroes" || field === "Aggro") return false;
  const values = props.rows.map(r => Number(r.attributes?.[field]));
  return Math.max(...values) === value && Math.min(...values) < value;
}
watch(() => props.rows.length, count => { if (!count) dialog.value?.close(); });
</script>

<template>
  <div v-if="rows.length" class="compare-bar">
    <span role="status">{{ rows.length }} of 3 selected</span>
    <button @click="emit('clear')">Clear</button>
    <button class="primary" aria-haspopup="dialog" @click="dialog?.showModal()">Compare <span class="mobile-count">({{ rows.length }}/3)</span></button>
  </div>
  <dialog ref="dialog" class="comparison" :aria-label="'Compare ' + category" @click.self="dialog?.close()">
    <div v-if="rows.length">
      <header>
        <strong>Compare {{ category.toLowerCase() }}</strong>
        <button @click="dialog?.close()">Close</button>
      </header>
      <p v-if="rows.length === 1">Select up to two more entries to compare.</p>
      <p v-if="rows.length === 3" class="hint">Scroll sideways to see all three.</p>
      <div class="matrix" tabindex="0" role="region" aria-label="Comparison table">
        <table>
          <thead><tr>
            <th scope="col">Attribute</th>
            <th v-for="row in rows" :key="row.id" scope="col">
              {{ row.name }}
              <button :aria-label="'Remove ' + row.name" @click="emit('remove', row.id)">Remove</button>
            </th>
          </tr></thead>
          <tbody>
            <tr v-for="field in fields" :key="field">
              <th scope="row" :data-tone="field">{{ field }}</th>
              <td v-for="row in rows" :key="row.id" :class="{ leading: leading(field, row.attributes?.[field]) }"
                :data-tone="['Rarity','Tier','Curse'].includes(field) ? row.attributes?.[field] : undefined">{{ row.attributes?.[field] ?? "—" }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </dialog>
</template>
