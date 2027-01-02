// Evaluates each configured music plugin against a small fixed song list using real network
// calls: search hit, title/artist/duration accuracy, getMediaSource success, media URL
// reachability and latency. Each plugin runs in an isolated worker process so a broken plugin
// cannot poison or block the others.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { appendFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");
const WORKER = path.join(SCRIPT_DIR, "lib", "music-quality-worker.mjs");

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) args[key] = true;
    else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const configPath = path.resolve(ROOT, typeof args.config === "string" ? args.config : "config/music-quality.json");
const outputPath = path.resolve(ROOT, typeof args.output === "string" ? args.output : "reports/music-quality.json");
const summaryPath = typeof args.summary === "string" ? path.resolve(process.cwd(), args.summary) : null;

function readConfig() {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  if (!config || !Array.isArray(config.songs) || config.songs.length === 0) throw new Error("config.songs must be a non-empty array");
  if (!Array.isArray(config.plugins) || config.plugins.length === 0) throw new Error("config.plugins must be a non-empty array");
  for (const song of config.songs) {
    if (!song || typeof song.title !== "string" || !song.title.trim()) throw new Error("every song needs a title");
  }
  for (const plugin of config.plugins) {
    if (!plugin || typeof plugin.file !== "string" || !plugin.file.trim()) throw new Error("every plugin needs a file");
  }
  return config;
}

function median(values) {
  const sorted = values.filter((value) => typeof value === "number" && Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[middle - 1] + sorted[middle]) / 2) : sorted[middle];
}

function runPluginWorker(pluginFile, pluginConfig, songs, limits) {
  return new Promise((resolve) => {
    const resultFile = path.join(
      tmpdir(),
      `letv-music-quality-result-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
    );
    const child = spawn(
      process.execPath,
      [WORKER, pluginFile, JSON.stringify(pluginConfig || {}), JSON.stringify(songs), JSON.stringify(limits), resultFile],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      if (stdout.length > 8000) stdout = stdout.slice(-8000);
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, Number(limits.pluginTimeoutMs) || 180000);
    const finish = async (code, signal, spawnError) => {
      clearTimeout(timer);
      let result = null;
      try {
        result = JSON.parse(await readFile(resultFile, "utf8"));
      } catch {
        result = null;
      }
      await unlink(resultFile).catch(() => {});
      if (result) {
        if (timedOut) result.fatal = `plugin worker timed out after ${limits.pluginTimeoutMs}ms`;
        resolve(result);
        return;
      }
      resolve({
        entries: [],
        fatal: spawnError
          ? String(spawnError.message || spawnError)
          : `plugin worker exited without a result (code=${code}, signal=${signal}) ${stderr.slice(-300)}`.trim(),
      });
    };
    child.on("error", (error) => void finish(null, null, error));
    child.on("close", (code, signal) => void finish(code, signal, null));
  });
}

function summarizePlugin(plugin, result) {
  const entries = Array.isArray(result.entries) ? result.entries : [];
  const searchOk = entries.filter((entry) => entry.searchOk).length;
  const matched = entries.filter((entry) => entry.matched).length;
  const accurate = entries.filter((entry) => entry.accurate).length;
  const mediaOk = entries.filter((entry) => entry.mediaOk).length;
  const playable = entries.filter((entry) => entry.playable).length;
  const durationMismatch = entries.filter((entry) => entry.durationOk === false).length;
  const searchMedianMs = median(entries.map((entry) => entry.searchMs));
  const mediaMedianMs = median(entries.filter((entry) => entry.mediaMs !== null).map((entry) => entry.mediaMs));
  const totalMedianMs = median(
    entries
      .filter((entry) => entry.mediaMs !== null)
      .map((entry) => entry.searchMs + entry.mediaMs + (entry.probeMs ?? 0)),
  );
  return {
    id: plugin.id || plugin.file,
    name: plugin.name || plugin.id || plugin.file,
    file: plugin.file,
    songs: entries.length,
    searchOk,
    matched,
    accurate,
    mediaOk,
    playable,
    durationMismatch,
    searchMedianMs,
    mediaMedianMs,
    totalMedianMs,
    fatal: result.fatal || null,
    entries,
  };
}

function compareRanked(a, b) {
  return (
    b.playable - a.playable ||
    b.accurate - a.accurate ||
    b.matched - a.matched ||
    (a.totalMedianMs ?? Number.MAX_SAFE_INTEGER) - (b.totalMedianMs ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name)
  );
}

function renderSummary(report) {
  const lines = [];
  lines.push("## 音乐源质量评测");
  lines.push("");
  lines.push(`评测歌曲：${report.songs.map((song) => song.title).join("、")}；每首取搜索结果中最匹配的一项，并实际调用 \`getMediaSource\` 与媒体 URL 探测。`);
  lines.push("");
  lines.push("| 排名 | 音源 | 搜索命中 | 匹配准确 | 播放地址 | 实际可播 | 时长不符 | 搜索中位(ms) | 取链中位(ms) | 中位总耗时(ms) |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const plugin of report.ranking) {
    const total = plugin.songs || report.songs.length;
    lines.push(
      `| ${plugin.rank} | ${plugin.name} | ${plugin.searchOk}/${total} | ${plugin.accurate}/${total} | ${plugin.mediaOk}/${total} | ${plugin.playable}/${total} | ${plugin.durationMismatch}/${total} | ${plugin.searchMedianMs ?? "-"} | ${plugin.mediaMedianMs ?? "-"} | ${plugin.totalMedianMs ?? "-"} |`,
    );
  }
  const failures = report.ranking.filter((plugin) => plugin.fatal || plugin.entries.some((entry) => entry.error));
  if (failures.length > 0) {
    lines.push("");
    lines.push("<details><summary>失败样例</summary>");
    lines.push("");
    for (const plugin of failures) {
      if (plugin.fatal) {
        lines.push(`- **${plugin.name}**: ${plugin.fatal.replace(/\s+/g, " ").slice(0, 300)}`);
        continue;
      }
      for (const entry of plugin.entries.filter((item) => item.error).slice(0, 3)) {
        lines.push(`- **${plugin.name}** / ${entry.song}: ${entry.error}`);
      }
    }
    lines.push("");
    lines.push("</details>");
  }
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const config = readConfig();
  const selectedIds = typeof args.plugins === "string" ? new Set(args.plugins.split(",").map((id) => id.trim()).filter(Boolean)) : null;
  const plugins = config.plugins.filter((plugin) => !selectedIds || selectedIds.has(plugin.id) || selectedIds.has(plugin.file));
  if (plugins.length === 0) throw new Error("no matching plugins selected");
  const songs = typeof args["songs-limit"] === "string" ? config.songs.slice(0, Math.max(1, Number(args["songs-limit"]) || config.songs.length)) : config.songs;
  const configuredLimits = config.limits || {};
  const limits = {
    searchTimeoutMs: Number(configuredLimits.searchTimeoutMs) || 15000,
    mediaTimeoutMs: Number(configuredLimits.mediaTimeoutMs) || 10000,
    probeTimeoutMs: Number(configuredLimits.probeTimeoutMs) || 10000,
    httpTimeoutMs: Number(configuredLimits.httpTimeoutMs) || 25000,
    pluginTimeoutMs: Number(configuredLimits.pluginTimeoutMs) || 180000,
  };
  const startedAt = new Date().toISOString();
  const results = [];
  for (const plugin of plugins) {
    const pluginFile = path.resolve(ROOT, plugin.file);
    if (!existsSync(pluginFile)) {
      results.push(summarizePlugin(plugin, { entries: [], fatal: `plugin file not found: ${plugin.file}` }));
      console.error(`✗ ${plugin.name}: file not found`);
      continue;
    }
    console.log(`→ 评测 ${plugin.name} (${plugin.file})…`);
    const raw = await runPluginWorker(pluginFile, plugin.config || {}, songs, limits);
    const summary = summarizePlugin(plugin, raw);
    results.push(summary);
    console.log(
      `  ${summary.fatal ? "失败" : "完成"}: 搜索 ${summary.searchOk}/${summary.songs}，准确 ${summary.accurate}/${summary.songs}，取链 ${summary.mediaOk}/${summary.songs}，可播 ${summary.playable}/${summary.songs}`,
    );
  }
  const ranking = results.slice().sort(compareRanked).map((plugin, index) => ({ ...plugin, rank: index + 1 }));
  const report = {
    updatedAt: new Date().toISOString(),
    startedAt,
    songs: songs.map((song) => ({ title: song.title, artist: song.artist || "", duration: song.duration ?? null })),
    limits,
    plugins: results,
    ranking,
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  const summary = renderSummary(report);
  console.log("");
  console.log(summary);
  if (summaryPath) {
    await appendFile(summaryPath, `${summary}\n`, "utf8");
  }
  const totalPlayable = results.reduce((sum, plugin) => sum + plugin.playable, 0);
  if (totalPlayable === 0) {
    console.error("所有被测音乐源均未返回实际可播放地址");
    process.exitCode = 2;
  }
  console.log(`报告已写入 ${path.relative(ROOT, outputPath)}`);
}

main().catch((error) => {
  console.error(error?.stack || error?.message || error);
  process.exitCode = 1;
});
