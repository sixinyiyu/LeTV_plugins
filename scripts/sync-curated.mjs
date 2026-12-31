import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const configPath = path.join(ROOT, "config/curated-sources.json");
const reportPath = path.join(ROOT, "reports/curated-status.json");
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36";
const TIMEOUT_MS = 30_000;
const VIDEO_INFO_MARKER = "window.pageInfo = window.videoInfo = ";

async function fetchText(url) {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return await response.text();
}

/** Extracts the JSON object assigned to `window.videoInfo` from an AcFun video page. */
export function extractVideoInfo(html) {
  const marker = html.indexOf(VIDEO_INFO_MARKER);
  if (marker < 0) throw new Error("AcFun videoInfo payload not found");
  const start = html.indexOf("{", marker + VIDEO_INFO_MARKER.length);
  if (start < 0) throw new Error("AcFun videoInfo object not found");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
    } else if (char === "\"") {
      inString = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(html.slice(start, index + 1));
    }
  }
  throw new Error("AcFun videoInfo payload is incomplete");
}

/** Picks the highest-quality H.264 HLS representation from `ksPlayJson`. */
export function pickPlayUrl(videoInfo) {
  const current = videoInfo?.currentVideoInfo;
  if (!current) throw new Error("AcFun currentVideoInfo is missing");
  const raw = current.ksPlayJson || current.ksPlayJsonHevc;
  if (typeof raw !== "string" || !raw.trim()) throw new Error("AcFun ksPlayJson is missing");
  const play = JSON.parse(raw);
  const representations = [];
  for (const adaptation of play.adaptationSet ?? []) {
    for (const representation of adaptation.representation ?? []) {
      if (typeof representation.url !== "string" || !representation.url.trim()) continue;
      representations.push(representation);
    }
  }
  if (representations.length === 0) throw new Error("AcFun returned no playback representations");

  representations.sort((a, b) => {
    const heightDiff = (Number(b.height) || 0) - (Number(a.height) || 0);
    if (heightDiff !== 0) return heightDiff;
    return (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0);
  });

  const url = representations[0].url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("AcFun returned an invalid playback URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported playback URL protocol: ${parsed.protocol}`);
  }
  if (parsed.hostname !== "acfun.cn" && !parsed.hostname.endsWith(".acfun.cn")) {
    throw new Error(`Unexpected playback URL host: ${parsed.hostname}`);
  }
  return url;
}

/** "关口知宏中国铁道大纪行4.吉安-西安" -> "第4集 吉安-西安". */
export function normalizeEpisodeName(title, index) {
  const text = typeof title === "string" ? title.trim() : "";
  const match = /(\d+)\s*[.、．]\s*(.+)$/.exec(text);
  if (match) return `第${Number(match[1])}集 ${match[2].trim()}`;
  return text || `第${index}集`;
}

async function verifyPlaylist(url) {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for playlist`);
  const body = await response.text();
  if (!body.trimStart().startsWith("#EXTM3U")) throw new Error("Response is not an HLS playlist");
}

async function refreshSource(source) {
  const pageUrl = String(source.pageUrl ?? "").replace(/_\d+$/, "");
  if (!pageUrl) throw new Error("pageUrl is required");

  const firstHtml = await fetchText(`${pageUrl}_1`);
  const firstInfo = extractVideoInfo(firstHtml);
  const videoList = Array.isArray(firstInfo.videoList) ? firstInfo.videoList : [];
  const count = Math.max(1, videoList.length);
  const episodes = [];

  for (let index = 1; index <= count; index += 1) {
    const html = index === 1 ? firstHtml : await fetchText(`${pageUrl}_${index}`);
    const info = extractVideoInfo(html);
    const url = pickPlayUrl(info);
    await verifyPlaylist(url);
    const title = videoList[index - 1]?.title ?? info.currentVideoInfo?.title ?? "";
    episodes.push({ name: normalizeEpisodeName(title, index), url });
  }
  return episodes;
}

async function main() {
  const config = JSON.parse(readFileSync(configPath, "utf8"));
  const sources = Array.isArray(config.sources) ? config.sources : [];
  const report = {
    updatedAt: new Date().toISOString(),
    status: sources.length === 0 ? "skipped" : "completed",
    sources: [],
  };

  if (sources.length === 0) {
    report.reason = "no curated sources configured";
  } else {
    const documents = new Map();
    for (const source of sources) {
      const result = {
        id: source.id,
        file: source.file,
        mediaId: source.mediaId,
        lineName: source.lineName ?? "AcFun",
        pageUrl: source.pageUrl,
        status: "unknown",
        episodes: 0,
        changed: false,
      };
      try {
        const episodes = await refreshSource(source);
        const target = path.join(ROOT, source.file);
        if (!documents.has(target)) {
          if (!existsSync(target)) throw new Error(`curated file not found: ${source.file}`);
          documents.set(target, {
            before: readFileSync(target, "utf8"),
            document: JSON.parse(readFileSync(target, "utf8")),
          });
        }
        const entry = documents.get(target);
        const item = Array.isArray(entry.document.items)
          ? entry.document.items.find((candidate) => candidate.id === source.mediaId)
          : null;
        if (!item) throw new Error(`curated item not found: ${source.mediaId}`);

        const lineName = source.lineName ?? "AcFun";
        const playlines = Array.isArray(item.playlines) ? item.playlines : [];
        const nextLine = { name: lineName, episodes };
        const lineIndex = playlines.findIndex((line) => line?.name === lineName);
        if (lineIndex >= 0) playlines[lineIndex] = nextLine;
        else playlines.push(nextLine);
        item.playlines = playlines;
        item.episodeCount = episodes.length;
        entry.document.updatedAt = new Date().toISOString().slice(0, 10);

        result.status = "updated";
        result.episodes = episodes.length;
        result.changed = true;
      } catch (error) {
        result.status = "fetch_failed";
        result.error = error instanceof Error ? error.message : String(error);
        console.warn(`${source.id}: ${result.error}; keeping old file`);
      }
      report.sources.push(result);
    }

    for (const [target, entry] of documents) {
      const output = `${JSON.stringify(entry.document, null, 2)}\n`;
      if (output === entry.before) continue;
      writeFileSync(target, output);
    }
  }

  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));

  if (sources.length > 0 && report.sources.every((source) => source.status === "fetch_failed")) {
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
