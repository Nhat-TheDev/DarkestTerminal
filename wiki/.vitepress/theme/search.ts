import type { SearchEntry } from "../../../tools/wiki/catalog";

export function rankSearch(rows: SearchEntry[], query: string): SearchEntry[] {
  const phrase = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!phrase) return [];
  const words = phrase.split(" ");
  const buckets: SearchEntry[][] = [[], [], [], [], []];
  for (const row of rows) {
    const name = row.name.toLowerCase();
    const effect = name + " " + row.summary.toLowerCase();
    const text = effect + " " + row.category.toLowerCase() + " " + row.keywords.toLowerCase();
    if (!words.every(word => text.includes(word))) continue;
    const score = name === phrase ? 0 : name.startsWith(phrase) ? 1 :
      words.every(word => name.includes(word)) ? 2 : words.every(word => effect.includes(word)) ? 3 : 4;
    buckets[score]!.push(row);
  }
  return buckets.flat();
}
