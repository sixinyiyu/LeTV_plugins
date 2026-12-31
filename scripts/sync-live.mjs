import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mapLimit, probeUrl } from "./lib/probe.mjs";
import { isExcludedLiveEntry, parsePlaylist, playlistEntries, serializePlaylist } from "./lib/playlist.mjs";
import { mergeLiveEntries, renderMergedPlaylist } from "./lib/live-merge.mjs";
import { buildConfigAggregate, writeAggregate } from "./lib/aggregate.mjs";

const ROOT = process.cwd();
const sourcesPath = path.join(ROOT, "config/live-sources.json");
const optionsPath = path.join(ROOT, "config/live-sync.json");
const reportPath = path.join(ROOT, "reports/live-status.json");

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

async function fetchText(url, timeoutMs = 20000, attempts = 3) {
  const total = Math.max(1, Number(attempts) || 1);
  let lastError;
  for (let attempt = 1; attempt <= total; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "user-agent": "LeTV_plugins-sync/1.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < total) await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  throw lastError;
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

function readExistingEntries(file) {
  if (!existsSync(file)) return [];
  try {
    return playlistEntries(parsePlaylist(readFileSync(file, "utf8")));
  } catch {
    return [];
  }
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
  if (report.merged) {
    const merged = report.merged;
    lines.push(
      "",
      `- 多线优选：\`${merged.file}\`，状态 ${merged.status}，频道 ${merged.channels ?? 0}，线路 ${merged.lines ?? 0}，每频道最多 ${merged.maxLinesPerChannel ?? 5} 条，去重 ${merged.duplicates ?? 0}，超限 ${merged.overLimit ?? 0}。`,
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
  const fetchRetries = Math.max(1, Math.floor(Number(options.fetchRetries ?? 3)));
  const maxLinesPerChannel = Math.max(1, Math.floor(Number(options.maxLinesPerChannel ?? 5)));
  const mergedOutput = typeof options.mergedOutput === "string" && options.mergedOutput.trim()
    ? options.mergedOutput.trim()
    : "live/merged.m3u";

  const report = {
    updatedAt: new Date().toISOString(),
    options: { concurrency, timeoutMs, retries, maxRedirects, maxBytes, minRetentionRatio, fetchRetries, maxLinesPerChannel },
    sources: [],
  };

  const fetched = [];
  const unique = new Map();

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
      const raw = await fetchText(source.upstream, 20000, fetchRetries);
      const parsed = parsePlaylist(raw);
      const entries = playlistEntries(parsed);
      const candidates = entries.filter((entry) => !isExcludedLiveEntry(entry));
      result.totalEntries = entries.length;
      result.excludedEntries = entries.length - candidates.length;
      if (candidates.length === 0) {
        result.status = "empty_source";
        result.error = "upstream playlist has no playable entries";
        console.warn(`${source.id}: empty upstream playlist; keeping old file`);
        fetched.push({ source, result, parsed, entries, candidates, ok: false, started });
        continue;
      }
      for (const entry of candidates) {
        const key = probeKey(entry);
        if (!unique.has(key)) unique.set(key, entry);
      }
      fetched.push({ source, result, parsed, entries, candidates, ok: true, started });
    } catch (error) {
      result.status = "fetch_failed";
      result.error = error instanceof Error ? error.message : String(error);
      console.warn(`${source.id}: ${result.error}; keeping old file`);
      fetched.push({ source, result, ok: false, started });
    }
  }

  const uniqueList = [...unique.entries()];
  if (uniqueList.length > 0) {
    console.log(`[live] probing ${uniqueList.length} unique stream URLs across ${fetched.filter((item) => item.ok).length} sources`);
  }
  const outcomes = new Map();
  await mapLimit(uniqueList, concurrency, async ([key, entry]) => {
    const probed = await probeUrl(entry.url, entry.headers, {
      timeoutMs,
      retries,
      maxRedirects,
      maxBytes,
    });
    outcomes.set(key, probed);
  });

  const mergeInputs = [];

  for (const item of fetched) {
    const { source, result } = item;
    const target = path.join(ROOT, source.file);

    if (!item.ok) {
      result.durationMs = Date.now() - item.started;
      const oldEntries = readExistingEntries(target);
      result.fallback = oldEntries.length > 0 ? "old_file" : null;
      if (oldEntries.length > 0) {
        result.fallbackEntries = oldEntries.length;
        mergeInputs.push({ sourceId: source.id, entries: oldEntries.map((entry) => ({ entry })) });
      }
      report.sources.push(result);
      continue;
    }

    const { parsed, entries, candidates } = item;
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
    let accepted = false;

    if (keep.size === 0) {
      result.status = "rejected_empty";
      result.error = "all entries failed the probe; keeping old file";
      console.warn(`${source.id}: all entries failed; keeping old file`);
    } else if (
      candidates.length >= 50 &&
      result.keptEntries / candidates.length < minRetentionRatio
    ) {
      result.status = "rejected_low_retention";
      result.error = `kept ${result.keptEntries}/${candidates.length}, below ${minRetentionRatio}`;
      console.warn(`${source.id}: retention too low; keeping old file`);
    } else {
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
      accepted = true;
      mergeInputs.push({
        sourceId: source.id,
        entries: candidates
          .filter((entry) => keep.has(entry))
          .map((entry) => {
            const outcome = outcomes.get(probeKey(entry));
            return { entry, latencyMs: outcome?.status === "ok" ? outcome.latencyMs : undefined };
          }),
      });
    }

    if (!accepted) {
      const oldEntries = readExistingEntries(target);
      if (oldEntries.length > 0) mergeInputs.push({ sourceId: source.id, entries: oldEntries.map((entry) => ({ entry })) });
    }

    result.durationMs = Date.now() - item.started;
    report.sources.push(result);
  }

  if (!fetched.some((item) => item.ok)) {
    report.merged = {
      file: mergedOutput,
      status: "skipped",
      reason: "all sources failed",
      maxLinesPerChannel,
    };
  } else {
    const merged = mergeLiveEntries(mergeInputs, { maxLinesPerChannel });
    if (merged.channels.length === 0) {
      report.merged = { file: mergedOutput, status: "skipped", reason: "no playable entries", ...merged.stats };
      console.warn("[live] merged playlist skipped: no playable entries");
    } else {
      const headerLines = fetched.find((item) =>
        item.ok && (item.parsed?.headerLines || []).some((line) => /^#EXTM3U/i.test(line)),
      )?.parsed?.headerLines;
      const output = renderMergedPlaylist(merged.channels, { headerLines });
      const target = path.join(ROOT, mergedOutput);
      const old = existsSync(target) ? readFileSync(target, "utf8") : null;
      const changed = old !== output;
      if (changed) {
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, output);
      }
      report.merged = {
        file: mergedOutput,
        status: changed ? "updated" : "unchanged",
        changed,
        ...merged.stats,
      };
      console.log(
        `[live] merged ${merged.stats.channels} channels / ${merged.stats.lines} lines (max ${maxLinesPerChannel}/channel, ${merged.stats.duplicates} duplicates removed)`,
      );
    }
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
  console.log(JSON.stringify({ summary: report.summary, merged: report.merged }));

  if (process.env.GITHUB_STEP_SUMMARY) {
    const summary = markdownSummary(report);
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`, { flag: "a" });
  }

  if (report.sources.length > 0 && report.sources.every((source) => source.status === "fetch_failed")) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
