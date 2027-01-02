import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { isExcludedLiveEntry, isExcludedLiveGroup, parsePlaylist, playlistEntries } from "./lib/playlist.mjs";
import { buildConfigAggregate, buildMusicAggregate } from "./lib/aggregate.mjs";
import { buildMusicPlugins } from "./lib/music-plugins.mjs";

const ROOT = process.cwd();
const CAPABILITIES = new Set(["catalog", "source", "resolver", "theme", "live", "music"]);
const MAX_PLUGIN_BYTES = 512 * 1024;
const errors = [];
const summary = { plugins: 0, curated: 0, live: 0, aggregates: 0, configs: 0 };

function error(message) {
  errors.push(message);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (cause) {
    error(`${path.relative(ROOT, file)}: invalid JSON: ${cause.message}`);
    return null;
  }
}

function walk(dir, extension) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...walk(full, extension));
    } else if (!extension || full.endsWith(extension)) {
      out.push(full);
    }
  }
  return out;
}

function parseManifest(source, label) {
  const lines = source.split(/\r?\n/);
  const comment = (line) => {
    const trimmed = line.trim();
    return trimmed.startsWith("//") ? trimmed.slice(2).trim() : null;
  };
  const start = lines.findIndex((line) => comment(line) === "==LeTVPlugin==");
  if (start < 0) throw new Error("missing // ==LeTVPlugin== block");
  const jsonLines = [];
  let closed = false;
  for (let index = start + 1; index < lines.length; index += 1) {
    const text = comment(lines[index]);
    if (text === null) throw new Error("manifest block contains a non-comment line");
    if (text === "==/LeTVPlugin==") {
      closed = true;
      break;
    }
    jsonLines.push(text);
  }
  if (!closed) throw new Error("missing // ==/LeTVPlugin== closing marker");
  let manifest;
  try {
    manifest = JSON.parse(jsonLines.join("\n"));
  } catch (cause) {
    throw new Error(`invalid manifest JSON: ${cause.message}`);
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("manifest must be a JSON object");
  }
  if (!manifest.id || typeof manifest.id !== "string") throw new Error("manifest.id is required");
  if (!manifest.name || typeof manifest.name !== "string") throw new Error("manifest.name is required");
  if (!Number.isInteger(manifest.version) || manifest.version <= 0) {
    throw new Error("manifest.version must be a positive integer");
  }
  if (manifest.api !== 2) throw new Error(`manifest.api must be 2 (got ${manifest.api})`);
  if (!Array.isArray(manifest.provides) || manifest.provides.length === 0) {
    throw new Error("manifest.provides must be a non-empty array");
  }
  for (const capability of manifest.provides) {
    if (!CAPABILITIES.has(capability)) throw new Error(`unknown capability: ${capability}`);
  }
  if (manifest.hosts !== undefined && !Array.isArray(manifest.hosts)) {
    throw new Error("manifest.hosts must be an array");
  }
  return manifest;
}

function validatePlugins() {
  const indexPath = path.join(ROOT, "index.json");
  const index = readJson(indexPath);
  if (!index) return;
  if (index.tvPluginIndex !== 2) error(`index.json: tvPluginIndex must be 2`);
  if (!index.name) error("index.json: name is required");
  if (!Array.isArray(index.plugins)) {
    error("index.json: plugins must be an array");
    return;
  }
  for (const [i, entry] of index.plugins.entries()) {
    const at = `index.json plugins[${i}]`;
    if (!entry || typeof entry.url !== "string" || !entry.url.trim()) {
      error(`${at}: url is required`);
      continue;
    }
    if (typeof entry.name !== "string" || !entry.name.trim()) error(`${at}: name is required`);
    if (!Array.isArray(entry.provides) || entry.provides.length === 0) {
      error(`${at}: provides must be a non-empty array`);
      continue;
    }
    const file = path.resolve(ROOT, entry.url);
    if (!file.startsWith(`${ROOT}${path.sep}`) && file !== ROOT) {
      error(`${at}: url escapes repository root`);
      continue;
    }
    if (!existsSync(file)) {
      error(`${at}: file not found: ${entry.url}`);
      continue;
    }
    const size = statSync(file).size;
    if (size > MAX_PLUGIN_BYTES) {
      error(`${entry.url}: file is ${size} bytes; exceeds the 512 KB plugin download limit`);
    }
    for (const capability of entry.provides) {
      if (!CAPABILITIES.has(capability)) error(`${at}: unknown capability: ${capability}`);
    }
    try {
      const manifest = parseManifest(readFileSync(file, "utf8"), entry.url);
      for (const capability of entry.provides) {
        if (!manifest.provides.includes(capability)) {
          error(`${entry.url}: index lists capability ${capability}, but manifest provides ${manifest.provides.join(", ")}`);
        }
      }
      summary.plugins += 1;
    } catch (cause) {
      error(`${entry.url}: ${cause.message}`);
    }
  }
}

function validateCurated() {
  for (const file of walk(path.join(ROOT, "curated"), ".json")) {
    const data = readJson(file);
    if (!data) continue;
    const rel = path.relative(ROOT, file);
    if (data.schema !== "letv.curated/v1") error(`${rel}: schema must be letv.curated/v1`);
    if (!data.id) error(`${rel}: id is required`);
    if (!data.name) error(`${rel}: name is required`);
    if (!Array.isArray(data.channels) || data.channels.length === 0) {
      error(`${rel}: channels must be a non-empty array`);
    }
    if (!Array.isArray(data.items)) {
      error(`${rel}: items must be an array`);
      continue;
    }
    const itemIds = new Set();
    for (const item of data.items) {
      if (!item || typeof item.id !== "string" || !item.id) {
        error(`${rel}: item without id`);
        continue;
      }
      if (itemIds.has(item.id)) error(`${rel}: duplicate item id ${item.id}`);
      itemIds.add(item.id);
    }
    const channelIds = new Set();
    for (const channel of data.channels || []) {
      if (!channel || typeof channel.id !== "string" || !channel.id) {
        error(`${rel}: channel without id`);
        continue;
      }
      if (channelIds.has(channel.id)) error(`${rel}: duplicate channel id ${channel.id}`);
      channelIds.add(channel.id);
      if (!Array.isArray(channel.subjects)) {
        error(`${rel}: channel ${channel.id} has no subjects array`);
        continue;
      }
      for (const subject of channel.subjects) {
        if (!subject || !Array.isArray(subject.widgets)) continue;
        for (const widget of subject.widgets) {
          const referenced = [...(widget?.itemIds || [])];
          for (const collection of widget?.collections || []) {
            if (!collection || typeof collection.id !== "string" || !collection.id) {
              error(`${rel}: widget ${widget.id || "?"} has a collection without id`);
              continue;
            }
            if (typeof collection.title !== "string" || !collection.title) {
              error(`${rel}: collection ${collection.id} is missing title`);
            }
            referenced.push(...(collection.itemIds || []));
          }
          for (const id of referenced) {
            if (!itemIds.has(id)) {
              error(`${rel}: widget ${widget.id || "?"} references missing item ${id}`);
            }
          }
        }
      }
    }
    summary.curated += 1;
  }
}

function isPrivateHost(hostname) {
  let host = String(hostname).trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (net.isIPv4(host)) {
    const [a, b] = host.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  if (net.isIPv6(host)) {
    if (host === "::" || host === "::1") return true;
    if (host.startsWith("::ffff:")) return isPrivateHost(host.slice(7));
    return host.startsWith("fc") || host.startsWith("fd") || /^fe[89ab]/.test(host) || host.startsWith("ff");
  }
  return false;
}

function validateLive() {
  const liveOptions = readJson(path.join(ROOT, "config/live-sync.json")) ?? {};
  const mergedOutput = typeof liveOptions.mergedOutput === "string" && liveOptions.mergedOutput.trim()
    ? liveOptions.mergedOutput.trim()
    : "live/merged.m3u";
  const maxLinesPerChannel = Math.max(1, Math.floor(Number(liveOptions.maxLinesPerChannel ?? 5)));

  for (const file of walk(path.join(ROOT, "live"), null)) {
    if (!file.endsWith(".m3u") && !file.endsWith(".txt")) continue;
    const rel = path.relative(ROOT, file);
    const relPosix = rel.split(path.sep).join("/");
    const text = readFileSync(file, "utf8");
    const parsed = parsePlaylist(text);
    const entries = playlistEntries(parsed);
    if (entries.length === 0) error(`${rel}: no playable live entries`);
    const excluded = entries.filter(isExcludedLiveEntry);
    if (excluded.length > 0) {
      error(`${rel}: contains ${excluded.length} excluded metadata/placeholder entr${excluded.length === 1 ? "y" : "ies"}`);
    }
    const excludedGroups = (parsed.groups ?? []).filter((group) => isExcludedLiveGroup(group.group));
    if (excludedGroups.length > 0) {
      error(`${rel}: contains excluded metadata group "${excludedGroups[0].group}"`);
    }
    if (relPosix === mergedOutput) {
      const lineCounts = new Map();
      const seenUrls = new Map();
      for (const entry of entries) {
        const key = `${entry.group ?? ""}\u0000${entry.name ?? ""}`;
        lineCounts.set(key, (lineCounts.get(key) ?? 0) + 1);
        const urls = seenUrls.get(key) ?? new Set();
        if (urls.has(entry.url)) error(`${rel}: duplicate stream URL in channel ${entry.name}`);
        urls.add(entry.url);
        seenUrls.set(key, urls);
      }
      const over = [...lineCounts.values()].filter((count) => count > maxLinesPerChannel);
      if (over.length > 0) {
        error(`${rel}: ${over.length} channel(s) exceed ${maxLinesPerChannel} lines`);
      }
    }
    for (const entry of entries) {
      try {
        const url = new URL(entry.url);
        if (isPrivateHost(url.hostname)) {
          error(`${rel}: private/local stream URL is not allowed: ${entry.name || entry.url}`);
          break;
        }
      } catch {
        error(`${rel}: invalid live URL: ${entry.url}`);
      }
    }
    summary.live += 1;
  }
}

function validateAggregates() {
  const expected = new Map([
    ["live.json", buildConfigAggregate(ROOT, "config/live-sources.json", "聚合直播源")],
    ["music.json", buildMusicAggregate(ROOT)],
    ["tvbox.json", buildConfigAggregate(ROOT, "config/tvbox-sources.json", "聚合 TVBox 配置")],
  ]);
  for (const [name, expectedValue] of expected) {
    const file = path.join(ROOT, name);
    const actual = readJson(file);
    if (!actual) continue;
    if (JSON.stringify(actual) !== JSON.stringify(expectedValue)) {
      error(`${name}: aggregate is out of date; run node scripts/build-aggregates.mjs`);
      continue;
    }
    const digestOk = actual.items.every((item) => {
      if (typeof item?.digest !== "string" || !item.digest.startsWith("sha256:")) return false;
      const target = path.join(ROOT, item.url);
      if (!existsSync(target)) return false;
      const digest = createHash("sha256").update(readFileSync(target)).digest("hex");
      return item.digest === `sha256:${digest}`;
    });
    if (!digestOk) {
      error(`${name}: item digest does not match file content`);
      continue;
    }
    summary.aggregates += 1;
  }
}

function validateConfigs() {
  const liveConfig = readJson(path.join(ROOT, "config/live-sources.json"));
  if (liveConfig) {
    if (!Array.isArray(liveConfig.sources)) error("config/live-sources.json: sources must be an array");
    else {
      const ids = new Set();
      for (const source of liveConfig.sources) {
        if (!source?.id || ids.has(source.id)) error("config/live-sources.json: duplicate or missing id");
        ids.add(source?.id);
        if (!source?.file || !existsSync(path.join(ROOT, source.file))) {
          error(`config/live-sources.json: file not found for ${source?.id}: ${source?.file}`);
        }
        try {
          const url = new URL(source?.upstream);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error("unsupported scheme");
        } catch {
          error(`config/live-sources.json: invalid upstream for ${source?.id}`);
        }
      }
    }
    summary.configs += 1;
  }
  const musicConfig = readJson(path.join(ROOT, "config/music-sources.json"));
  if (musicConfig) {
    if (!Array.isArray(musicConfig.sources)) error("config/music-sources.json: sources must be an array");
    else {
      const ids = new Set();
      for (const source of musicConfig.sources) {
        if (!source?.id || ids.has(source.id)) error("config/music-sources.json: duplicate or missing id");
        ids.add(source?.id);
        if (source?.prefix !== undefined && (typeof source.prefix !== "string" || !/^[a-z0-9][a-z0-9._-]*$/i.test(source.prefix))) {
          error(`config/music-sources.json: invalid prefix for ${source?.id}`);
        }
        if (
          source?.excludePlatforms !== undefined &&
          (!Array.isArray(source.excludePlatforms) ||
            source.excludePlatforms.some((name) => typeof name !== "string" || !name.trim()))
        ) {
          error(`config/music-sources.json: invalid excludePlatforms for ${source?.id}`);
        }
        try {
          const url = new URL(source?.upstream);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error("unsupported scheme");
        } catch {
          error(`config/music-sources.json: invalid upstream for ${source?.id}`);
        }
      }
    }
    summary.configs += 1;
  }
  const tvboxConfig = readJson(path.join(ROOT, "config/tvbox-sources.json"));
  if (tvboxConfig) {
    if (!Array.isArray(tvboxConfig.sources)) error("config/tvbox-sources.json: sources must be an array");
    else {
      const ids = new Set();
      for (const source of tvboxConfig.sources) {
        if (!source?.id || ids.has(source.id)) error("config/tvbox-sources.json: duplicate or missing id");
        ids.add(source?.id);
        if (!source?.file || !existsSync(path.join(ROOT, source.file))) {
          error(`config/tvbox-sources.json: file not found for ${source?.id}: ${source?.file}`);
        }
        try {
          const url = new URL(source?.upstream);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error("unsupported scheme");
        } catch {
          error(`config/tvbox-sources.json: invalid upstream for ${source?.id}`);
        }
      }
    }
    summary.configs += 1;
  }

  for (const file of walk(path.join(ROOT, "sources"), ".json")) {
    const rel = path.relative(ROOT, file);
    const raw = readJson(file);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      error(`${rel}: TVBox config must be an object`);
      continue;
    }
    if (!Array.isArray(raw.sites) && !Array.isArray(raw.lives) && !Array.isArray(raw.urls)) {
      error(`${rel}: TVBox config must contain sites, lives or urls`);
    }
  }
}

function validateMusicSources() {
  const result = buildMusicPlugins({ check: true });
  for (const file of result.stale) {
    error(`${file}: generated music plugin is out of date; run node scripts/build-music-plugins.mjs`);
  }
}

validatePlugins();
validateCurated();
validateLive();
validateMusicSources();
validateAggregates();
validateConfigs();

if (errors.length > 0) {
  console.error(`Validation failed (${errors.length} error(s)):`);
  for (const message of errors) console.error(`- ${message}`);
  process.exitCode = 1;
} else {
  console.log(
    `Validation passed: ${summary.plugins} plugin(s), ${summary.curated} curated file(s), ${summary.live} live file(s), ${summary.aggregates} aggregate(s), ${summary.configs} config(s).`,
  );
}
