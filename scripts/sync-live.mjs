import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mapLimit, probeUrl } from "./lib/probe.mjs";
import { isExcludedLiveEntry, parsePlaylist, playlistEntries, serializePlaylist } from "./lib/playlist.mjs";
import { buildConfigAggregate, writeAggregate } from "./lib/aggregate.mjs";

const ROOT = process.cwd();
const sourcesPath = path.join(ROOT, "config/live-sources.json");
const optionsPath = path.join(ROOT, "config/live-sync.json");
const reportPath = path.join(ROOT, "reports/live-status.json");

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

async function fetchText(url, timeoutMs = 20000) {
  const response = await fetch(url, {
    headers: { "user-agent": "LeTV_plugins-sync/1.0" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.text();
}

function headersKey(headers) {
  return Object.entries(headers || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
    .join("\n");
}

function probeKey(entry) {
  return `${entry.url}\n${headersKey(entry.headers)}`;
}

function markdownSummary(report) {
  const lines = [
    "## LeTV 直播源巡检",
    "",
    "| 源 | 状态 | 总线路 | 过滤占位 | 保留 | 排除 | 跳过探测 | 变化 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const source of report.sources) {
    lines.push(
      `| ${source.name || source.id} | ${source.status} | ${source.totalEntries ?? 0} | ${source.excludedEntries ?? 0} | ${source.keptEntries ?? 0} | ${source.droppedEntries ?? 0} | ${source.skipped ?? 0} | ${source.changed ? "是" : "否"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const config = readJson(sourcesPath);
  const options = readJson(optionsPath);
  const concurrency = Math.max(1, Number(options.concurrency ?? 32));
  const maxRedirects = Number(options.maxRedirects ?? 5);
  const maxBytes = Number(options.maxBytes ?? 65536);
  const timeoutMs = Number(options.timeoutMs ?? 6000);
  const retries = Number(options.retries ?? 1);
  const minRetentionRatio = Number(options.minRetentionRatio ?? 0);

  const report = {
    updatedAt: new Date().toISOString(),
    options: { concurrency, timeoutMs, retries, maxRedirects, maxBytes, minRetentionRatio },
    sources: [],
  };

  const probeCache = new Map();

  for (const source of config.sources || []) {
    const started = Date.now();
    const result = {
      id: source.id,
      name: source.name,
      file: source.file,
      upstream: source.upstream,
      status: "unknown",
      totalEntries: 0,
      excludedEntries: 0,
      keptEntries: 0,
      droppedEntries: 0,
      ok: 0,
      failed: 0,
      skipped: 0,
      changed: false,
      durationMs: 0,
    };

    try {
      const raw = await fetchText(source.upstream);
      const parsed = parsePlaylist(raw);
      const entries = playlistEntries(parsed);
      const candidates = entries.filter((entry) => !isExcludedLiveEntry(entry));
      result.totalEntries = entries.length;
      result.excludedEntries = entries.length - candidates.length;
      if (candidates.length === 0) {
        result.status = "empty_source";
        result.error = "upstream playlist has no playable entries";
        result.durationMs = Date.now() - started;
        report.sources.push(result);
        console.warn(`${source.id}: empty upstream playlist; keeping old file`);
        continue;
      }

      const unique = new Map();
      for (const entry of candidates) {
        const key = probeKey(entry);
        if (!unique.has(key)) unique.set(key, entry);
      }

      console.log(`[${source.id}] probing ${unique.size} unique stream URLs (${candidates.length} entries, ${result.excludedEntries} metadata filtered)`);
      const outcomes = new Map();
      await mapLimit([...unique.entries()], concurrency, async ([key, entry]) => {
        let probed = probeCache.get(key);
        if (!probed) {
          probed = await probeUrl(entry.url, entry.headers, {
            timeoutMs,
            retries,
            maxRedirects,
            maxBytes,
          });
          probeCache.set(key, probed);
        }
        outcomes.set(key, probed);
      });

      const keep = new Set();
      for (const entry of candidates) {
        const outcome = outcomes.get(probeKey(entry));
        if (outcome?.status === "ok") {
          result.ok += 1;
          keep.add(entry);
        } else if (outcome?.status === "skipped" && outcome.reason !== "private_host") {
          result.skipped += 1;
          keep.add(entry);
        } else {
          result.failed += 1;
        }
      }

      result.keptEntries = keep.size;
      result.droppedEntries = entries.length - keep.size;
      const target = path.join(ROOT, source.file);

      if (keep.size === 0) {
        result.status = "rejected_empty";
        result.error = "all entries failed the probe; keeping old file";
        result.durationMs = Date.now() - started;
        report.sources.push(result);
        console.warn(`${source.id}: all entries failed; keeping old file`);
        continue;
      }

      if (
        candidates.length >= 50 &&
        result.keptEntries / candidates.length < minRetentionRatio
      ) {
        result.status = "rejected_low_retention";
        result.error = `kept ${result.keptEntries}/${candidates.length}, below ${minRetentionRatio}`;
        result.durationMs = Date.now() - started;
        report.sources.push(result);
        console.warn(`${source.id}: retention too low; keeping old file`);
        continue;
      }

      const output = serializePlaylist(parsed, (entry) => keep.has(entry));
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

    result.durationMs = Date.now() - started;
    report.sources.push(result);
  }

  writeAggregate(
    ROOT,
    "live.json",
    buildConfigAggregate(ROOT, "config/live-sources.json", "聚合直播源"),
  );

  report.summary = report.sources.reduce(
    (acc, source) => {
      acc.totalEntries += source.totalEntries || 0;
      acc.excludedEntries += source.excludedEntries || 0;
      acc.keptEntries += source.keptEntries || 0;
      acc.droppedEntries += source.droppedEntries || 0;
      acc.skipped += source.skipped || 0;
      return acc;
    },
    { totalEntries: 0, excludedEntries: 0, keptEntries: 0, droppedEntries: 0, skipped: 0 },
  );

  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report.summary));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = markdownSummary(report);
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`, { flag: "a" });
  }

  const fetchFailed = report.sources.filter((source) => source.status === "fetch_failed");
  for (const source of fetchFailed) {
    // Surface single-source upstream failures in the Actions summary instead of only keeping the old file.
    console.log(`::error::直播源 ${source.id} 拉取失败：${source.error}`);
  }

  if (report.sources.length > 0 && report.sources.every((source) => source.status === "fetch_failed")) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
