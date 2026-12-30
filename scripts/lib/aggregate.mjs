import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function toRelativeUrl(file) {
  return String(file).split(path.sep).join("/");
}

export function buildAggregate({ root, descPrefix, entries }) {
  const items = [];
  for (const entry of entries || []) {
    const file = toRelativeUrl(entry.file || "");
    if (!file) continue;
    const target = path.join(root, file);
    if (!existsSync(target)) continue;
    const name = String(entry.name || entry.id || file).trim() || file;
    items.push({
      name,
      url: file,
      digest: `sha256:${sha256File(target)}`,
    });
  }
  const suffix = items.length > 0 ? items.map((item) => item.name).join(" / ") : "暂无";
  return {
    desc: `${descPrefix}：${suffix}`,
    items,
  };
}

export function buildConfigAggregate(root, configPath, descPrefix) {
  const config = JSON.parse(readFileSync(path.join(root, configPath), "utf8"));
  const sources = Array.isArray(config.sources) ? config.sources : [];
  return buildAggregate({
    root,
    descPrefix,
    entries: sources.map((source) => ({ name: source.name || source.id, file: source.file })),
  });
}

export function buildMusicAggregate(root) {
  const indexPath = path.join(root, "index.json");
  const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : {};
  const plugins = Array.isArray(index.plugins) ? index.plugins : [];
  const entries = plugins
    .filter((entry) => Array.isArray(entry.provides) && entry.provides.includes("music"))
    .map((entry) => ({ name: entry.name || entry.url, file: entry.url }));
  return buildAggregate({ root, descPrefix: "聚合音乐源", entries });
}

export function writeAggregate(root, fileName, aggregate) {
  const target = path.join(root, fileName);
  writeFileSync(target, `${JSON.stringify(aggregate, null, 2)}\n`);
  return target;
}
