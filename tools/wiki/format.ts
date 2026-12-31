import type { Sprite } from "../../src/ui/sprites";

export function spriteSvg({ rows, palette }: Sprite): string {
  const width = rows[0]?.length;
  if (!width || rows.some(row => row.length !== width)) throw new Error("Invalid sprite dimensions");
  // Each sprite pixel occupies one terminal cell, twice as tall as it is wide.
  const cellHeight = 2;
  const pixels = rows.flatMap((row, y) => [...row].map((key, x) => {
    if (key === ".") return "";
    const color = palette[key];
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error("Invalid sprite color: " + key);
    return `<rect x="${x}" y="${y * cellHeight}" width="1" height="${cellHeight}" fill="${color}"/>`;
  }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${rows.length * cellHeight}" shape-rendering="crispEdges">${pixels.join("")}</svg>`;
}

// Keep game text literal in both Markdown and Vue templates.
export function literal(value: string): string {
  return value.replace(/[^a-zA-Z0-9 ,.!?'-]/gu, char => `&#${char.codePointAt(0)};`);
}

export function label(value: string): string {
  return literal(value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("-", " ").toLowerCase().replace(/^./, c => c.toUpperCase()));
}


export type Entry = { id: string; name: string };

export function entry(route: string, record: Entry): string {
  return `[${literal(record.name)}](./${route}.md#entry-${record.id})`;
}

export function heading(record: Entry, level: 2 | 3 = 2): string {
  return `${"#".repeat(level)} ${literal(record.name)} {#entry-${record.id}}\n\n`;
}

export function join(parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join("\n\n");
}

export function table(columns: string[], rows: (string | number)[][]): string {
  return [columns, columns.map(() => "---"), ...rows].map(row => "| " + row.join(" | ") + " |").join("\n");
}

export function spoiler(body: string): string {
  return "::: details Spoilers — reveal details\n\n" + body + "\n\n:::";
}

export function growth(axis: "Floor" | "Level", labels: string[], rows: number[][]): string {
  if (rows.some(row => row.length !== labels.length + 1 || !row.every(Number.isFinite))) throw new Error("Invalid stat series");
  return `<StatGrowth axis="${axis}" :labels='${JSON.stringify(labels)}' :rows='${JSON.stringify(rows)}' />`;
}
