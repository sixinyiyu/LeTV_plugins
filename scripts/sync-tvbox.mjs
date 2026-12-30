import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extractTvBoxSummary, parseTvBoxJson } from "./lib/tvbox.mjs";
import { buildConfigAggregate, writeAggregate } from "./lib/aggregate.mjs";

const ROOT = process.cwd();
const config = JSON.parse(readFileSync(path.join(ROOT, "config/tvbox-sources.json"), "utf8"));
const sources = Array.isArray(config.sources) ? config.sources : [];
const outputDir = path.join(ROOT, "sources");
const reportPath = path.join(ROOT, "reports/tvbox-status.json");

async function fetchText(url, timeoutMs = 30000) {
  const response = await fetch(url, {
    headers: { "user-agent": "okhttp/4.12.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.text();
}

async function main() {
  const report = {
    updatedAt: new Date().toISOString(),
    status: sources.length === 0 ? "skipped" : "completed",
    sources: [],
    files: [],
  };

  if (sources.length === 0) {
    report.reason = "no tvbox sources configured";
  } else {
    for (const source of sources) {
      const result = {
        id: source.id,
        name: source.name,
        file: source.file,
        upstream: source.upstream,
        status: "unknown",
        changed: false,
      };
      try {
        const text = await fetchText(source.upstream);
        const raw = parseTvBoxJson(text);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          throw new Error("TVBox config root must be an object");
        }
        Object.assign(result, extractTvBoxSummary(raw, source.upstream));

        const target = path.join(ROOT, source.file);
        const output = `${JSON.stringify(raw, null, 2)}\n`;
        const old = existsSync(target) ? readFileSync(target, "utf8") : null;
        if (old !== output) {
          mkdirSync(path.dirname(target), { recursive: true });
          writeFileSync(target, output);
          result.changed = true;
          result.status = "updated";
        } else {
          result.status = "unchanged";
        }
      } catch (error) {
        result.status = "fetch_failed";
        result.error = error instanceof Error ? error.message : String(error);
        console.warn(`${source.id}: ${result.error}; keeping old file`);
      }
      report.sources.push(result);
    }
  }

  writeAggregate(
    ROOT,
    "tvbox.json",
    buildConfigAggregate(ROOT, "config/tvbox-sources.json", "聚合 TVBox 配置"),
  );

  report.files = existsSync(outputDir)
    ? readdirSync(outputDir).filter((name) => name.endsWith(".json")).sort()
    : [];
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));

  if (sources.length > 0 && report.sources.every((source) => source.status === "fetch_failed")) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
