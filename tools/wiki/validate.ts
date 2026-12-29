import { dirname, join } from "node:path/posix";

export function validate(files: Map<string, string>) {
  const anchors = new Map<string, Set<string>>();
  for (const [path, body] of files) {
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)?\.(md|svg)$/.test(path)) throw new Error("Invalid wiki path " + path);
    if (!path.endsWith(".md")) continue;
    const invalid = body.match(/\b(undefined|null|NaN|Infinity)\b|\[object Object\]|\{\{/);
    if (invalid) throw new Error("Invalid content in " + path + " near " + body.slice(invalid.index! - 40, invalid.index! + 40));
    const ids = new Set<string>();
    for (const [, id] of body.matchAll(/\{#([^}]+)\}/g)) {
      if (!id || ids.has(id)) throw new Error("Duplicate wiki anchor " + path + "#" + id);
      ids.add(id);
    }
    anchors.set(path, ids);
  }
  for (const [path, body] of files) {
    if (!path.endsWith(".md")) continue;
    for (const [, markdown, html] of body.matchAll(/\]\(([^)]+)\)|(?:href|src)="([^"]+)"/g)) {
      const link = (markdown ?? html)!.replace(/\.html$/, ".md");
      const [file, hash] = link.split("#");
      const target = file ? join(dirname(path), file) : path;
      if (!files.has(target) || (hash && !anchors.get(target)?.has(hash))) throw new Error("Broken link in " + path + " to " + link);
    }
  }
}
