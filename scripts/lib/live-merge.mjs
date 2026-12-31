// Cross-source live channel normalization, duplicate removal and latency ranking.
//
// The per-source files stay unchanged for clients that want one upstream; the merged playlist puts
// every channel's fastest verified lines together (at most `maxLinesPerChannel`, default 5) and
// rewrites each EXTINF name/group to the same canonical value so the LeTV parser merges them into
// one channel's line list.

const QUALITY_SUFFIX = /(?:超清|高清|标清|蓝光|原画|流畅|线路\d+)/g;
const EDGE_PICTOGRAPH = /[\p{Extended_Pictographic}\uFE0F]/gu;
const SEPARATORS = /[\s\-_·•|/\\（）()\[\]【】,，。.：:]+/g;

/** Removes emoji/decoration and collapses whitespace while keeping a readable display name. */
export function cleanLiveName(value) {
  return String(value ?? "")
    .replace(EDGE_PICTOGRAPH, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Canonical channel key: variants such as `CCTV-13 新闻`, `CCTV13` and `CCTV-13` share one key. */
export function normalizeChannelName(name) {
  let value = cleanLiveName(name).toLowerCase();
  value = value.replace(QUALITY_SUFFIX, " ");
  value = value.replace(/\s+/g, " ").trim();

  const cctv4k = /^cctv[\s\-_]*4k$/.exec(value);
  if (cctv4k) return "cctv4k";
  const cctvNumber = /^cctv[\s\-_]*(\d+\+?)(?:[\s\-_·]*([\s\S]*))?$/.exec(value);
  if (cctvNumber) return `cctv${cctvNumber[1]}`;

  const compact = value.replace(SEPARATORS, "");
  if (compact === "cgtn" || compact === "cgtn英语" || compact === "cgtnenglish") return "cgtn";
  if (compact === "cgtn记录") return "cgtn纪录";
  return compact;
}

/** Canonical group label used in the merged playlist (removes upstream emoji/prefix variants). */
export function normalizeGroupName(group) {
  const value = cleanLiveName(group).replace(/\s+/g, "");
  if (!value) return "其他";
  if (/^央视(?:频道)?$/.test(value)) return "央视频道";
  if (/^卫视(?:频道)?$/.test(value)) return "卫视频道";
  return value;
}

function headersKey(headers) {
  return Object.entries(headers || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}:${value}`)
    .join("\n");
}

function unquotedComma(line) {
  let comma = -1;
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ",") {
      comma = index;
      break;
    }
  }
  return comma;
}

function escapeAttr(value) {
  return String(value).replace(/"/g, "'");
}

function patchExtinf(line, name, group) {
  const comma = unquotedComma(line);
  let attrs = comma >= 0 ? line.slice(0, comma) : line;
  attrs = attrs.replace(/\s+group-title=(?:"[^"]*"|'[^']*'|[^\s,]+)/i, "").replace(/\s+$/, "");
  return `${attrs} group-title="${escapeAttr(group)}",${name}`;
}

function entryLines(item, name, group) {
  const source = item.entry ?? item;
  const rawLines = Array.isArray(source.lines) ? source.lines : [];
  if (rawLines.length > 0) {
    const [first, ...rest] = rawLines;
    return [
      patchExtinf(first, name, group),
      ...rest.map((line) => (/^#EXTGRP:/i.test(line) ? `#EXTGRP:${group}` : line)),
    ];
  }
  return [`#EXTINF:-1 group-title="${escapeAttr(group)}",${name}`, source.url];
}

/**
 * Merges entries from several sources.
 * `inputs` is an array of `{ sourceId, entries }`; each entry is `{ entry, latencyMs? }` or a raw
 * playlist entry. Measured (`ok`) lines rank first by latency; unmeasured fallback lines (for a
 * source whose refresh failed) rank last and only fill spare slots.
 */
export function mergeLiveEntries(inputs, { maxLinesPerChannel = 5 } = {}) {
  const limit = Math.max(1, Math.floor(Number(maxLinesPerChannel) || 5));
  const channels = new Map();
  let scanned = 0;

  for (const input of inputs || []) {
    for (const item of input.entries || []) {
      const entry = item.entry ?? item;
      const key = normalizeChannelName(entry?.name);
      if (!key || !entry?.url) continue;
      scanned += 1;
      const latencyMs = Number.isFinite(item.latencyMs) ? item.latencyMs : Number.POSITIVE_INFINITY;
      let channel = channels.get(key);
      if (!channel) {
        channel = { key, items: [] };
        channels.set(key, channel);
      }
      channel.items.push({
        entry,
        latencyMs,
        group: normalizeGroupName(entry.group),
        dedupeKey: `${entry.url}\n${headersKey(entry.headers)}`,
      });
    }
  }

  const merged = [];
  let duplicates = 0;
  let overLimit = 0;

  for (const channel of channels.values()) {
    // Display name selected from the fastest line, with quality markers removed for a tidy label.
    const sorted = [...channel.items].sort((a, b) => {
      if (a.latencyMs !== b.latencyMs) return a.latencyMs - b.latencyMs;
      return 0;
    });
    const seen = new Set();
    const selected = [];
    for (const item of sorted) {
      if (seen.has(item.dedupeKey)) {
        duplicates += 1;
        continue;
      }
      seen.add(item.dedupeKey);
      if (selected.length >= limit) {
        overLimit += 1;
        continue;
      }
      selected.push(item);
    }
    if (selected.length === 0) continue;
    const best = selected[0];
    const name = cleanLiveName(best.entry.name).replace(QUALITY_SUFFIX, " ").replace(/\s+/g, " ").trim() || cleanLiveName(best.entry.name) || best.entry.name;
    const group = best.group;
    merged.push({
      key: channel.key,
      name,
      group,
      lines: selected.map((item) => ({ ...item, name, group })),
    });
  }

  return {
    channels: merged,
    stats: {
      scanned,
      channels: merged.length,
      lines: merged.reduce((sum, channel) => sum + channel.lines.length, 0),
      duplicates,
      overLimit,
      maxLinesPerChannel: limit,
    },
  };
}

/** Renders merged channels as an M3U playlist (the format the LeTV live plugin parses natively). */
export function renderMergedPlaylist(channels, { headerLines } = {}) {
  const header = (headerLines || []).find((line) => /^#EXTM3U/i.test(line));
  const out = [header ? header : "#EXTM3U"];
  for (const channel of channels || []) {
    for (const line of channel.lines || []) {
      out.push(...entryLines(line, channel.name, channel.group));
    }
  }
  return `${out.join("\n")}\n`;
}
