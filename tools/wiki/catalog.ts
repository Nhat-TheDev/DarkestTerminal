import { join, literal } from "./format";

export type RecordRow = {
  id: string;
  name: string;
  summary: string;
  tags?: string[];
  attributes?: Record<string, string | number>;
  family?: string;
  spoiler?: boolean;
  url?: string;
  body: string;
};

export type SearchEntry = { name: string; category: string; url: string; summary: string; keywords: string };

export function searchable(text: string): string {
  return text.replace(/^::: details Spoilers[^\n]*\n[\s\S]*?^:::$/gm, "")
    .replace(/<[^>]+>|!\[[^\]]*\]\([^)]+\)|\{#[^}]+\}/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*|`]+/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, " ").trim();
}

const comparableRoutes = new Set([
  "/", "/skills.html", "/database/items.html", "/database/artifacts.html",
  "/database/abilities.html", "/database/forms.html",
]);

export function listing(index: SearchEntry[], category: string, route: string, rows: RecordRow[], filters: string[] = []) {
  const entries = rows.map(({ body, ...row }) => {
    const keywords = searchable(body);
    const url = row.url ?? route + "#entry-" + row.id;
    if (!row.spoiler) index.push({ name: row.name, category, url, summary: row.summary, keywords: [...row.tags ?? [], keywords].join(" ") });
    return { ...row, keywords };
  });
  // Attribute values contain game text, never template expressions.
  const json = (value: unknown) => JSON.stringify(value).replaceAll("&", "&amp;").replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("{", "&#123;");
  return join([
    `<Catalog${comparableRoutes.has(route) ? " can-compare" : ""} category="${literal(category)}" :entries='${json(entries)}' :filters='${json(filters)}'>`,
    ...rows.map(row => `<template #row-${row.id}>\n\n${row.body}\n\n</template>`),
    "</Catalog>",
  ]);
}
