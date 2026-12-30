const LIVE_SCHEMES = new Set(["http:", "https:", "rtsp:", "rtmp:", "udp:", "rtp:", "srt:", "mms:"]);

export function isLiveUrl(raw) {
  if (typeof raw !== "string") return false;
  const value = raw.trim();
  if (!value) return false;
  try {
    const url = new URL(value);
    return LIVE_SCHEMES.has(url.protocol.toLowerCase());
  } catch {
    return false;
  }
}

export function detectPlaylistFormat(text) {
  return /#EXTM3U|#EXTINF/i.test(text) ? "m3u" : "iptv";
}

function parseVlcOption(line, headers) {
  const rest = line.replace(/^#EXTVLCOPT:/i, "").trim();
  const eq = rest.indexOf("=");
  if (eq < 0) return;
  const key = rest.slice(0, eq).trim().toLowerCase();
  const value = rest.slice(eq + 1).trim();
  if (!value) return;
  const header = {
    "http-user-agent": "User-Agent",
    "http-referrer": "Referer",
    "http-referer": "Referer",
    "http-origin": "Origin",
    "http-cookie": "Cookie",
    "http-authorization": "Authorization",
  }[key];
  if (header) headers[header] = value;
}

function extinfMeta(line) {
  const body = line.replace(/^#EXTINF:/i, "");
  let comma = -1;
  let quote = null;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      comma = i;
      break;
    }
  }
  const name = comma >= 0 ? body.slice(comma + 1).trim() : "";
  const groupMatch = body.match(/group-title=(?:"([^"]*)"|'([^']*)')/i);
  return { name, group: (groupMatch?.[1] ?? groupMatch?.[2] ?? "").trim() };
}

export function parseM3u(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headerLines = [];
  const entries = [];
  let pending = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^#EXTINF:/i.test(line)) {
      const meta = extinfMeta(line);
      pending = { lines: [line], headers: {}, name: meta.name, group: meta.group };
      continue;
    }

    if (pending) {
      if (line.startsWith("#")) {
        pending.lines.push(line);
        if (/^#EXTVLCOPT:/i.test(line)) parseVlcOption(line, pending.headers);
        if (/^#EXTGRP:/i.test(line)) pending.group = line.replace(/^#EXTGRP:/i, "").trim();
        continue;
      }
      if (isLiveUrl(line)) {
        entries.push({
          url: line,
          lines: [...pending.lines, line],
          headers: { ...pending.headers },
          name: pending.name,
          group: pending.group,
        });
      }
      pending = null;
      continue;
    }

    if (line.startsWith("#") && entries.length === 0) {
      headerLines.push(line);
    }
  }

  return { format: "m3u", headerLines, entries };
}

export function parseIptv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const groups = [];
  let current = { headerLine: null, group: null, entries: [] };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;

    if (line.includes(",#genre#")) {
      if (current.headerLine !== null || current.entries.length > 0) groups.push(current);
      const group = line.slice(0, line.indexOf(",#genre#")).trim();
      current = { headerLine: line, group: group || null, entries: [] };
      continue;
    }

    const comma = line.indexOf(",");
    if (comma <= 0) continue;
    const name = line.slice(0, comma).trim();
    const url = line.slice(comma + 1).trim();
    if (!name || !isLiveUrl(url)) continue;
    current.entries.push({ name, url, line, headers: {}, group: current.group });
  }

  if (current.headerLine !== null || current.entries.length > 0) groups.push(current);
  return { format: "iptv", groups };
}

export function parsePlaylist(text) {
  return detectPlaylistFormat(text) === "m3u" ? parseM3u(text) : parseIptv(text);
}

export function playlistEntries(parsed) {
  if (parsed.format === "m3u") return parsed.entries;
  return parsed.groups.flatMap((group) => group.entries);
}

// Upstream playlists sometimes add a notice row ("更新时间" / timestamp / "关于本源" / "支持作者")
// under a "更新时间" group instead of a real channel. Drop only that metadata row, not real channels
// that happen to be grouped under the same upstream section.
const UPDATE_GROUP_PATTERN = /更新时间/;
const NOTICE_NAME_PATTERN = /更新时间|关于本源|支持作者/;
const TIMESTAMP_NAME_PATTERN = /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{8})\s+\d{1,2}:\d{2}(?::\d{2})?$/;

export function isExcludedLiveEntry(entry) {
  const group = String(entry?.group ?? "").trim();
  const name = String(entry?.name ?? "").trim();
  if (NOTICE_NAME_PATTERN.test(name)) return true;
  return UPDATE_GROUP_PATTERN.test(group) && TIMESTAMP_NAME_PATTERN.test(name);
}

export function isExcludedLiveGroup(group) {
  return UPDATE_GROUP_PATTERN.test(String(group ?? "").trim());
}

export function serializeM3u(parsed, keepEntry) {
  const out = [...parsed.headerLines];
  for (const entry of parsed.entries) {
    if (keepEntry(entry)) out.push(...entry.lines);
  }
  return `${out.join("\n")}\n`;
}

export function serializeIptv(parsed, keepEntry) {
  const out = [];
  for (const group of parsed.groups) {
    const kept = group.entries.filter((entry) => keepEntry(entry));
    if (kept.length === 0) continue;
    if (group.headerLine) {
      if (!isExcludedLiveGroup(group.group)) {
        out.push(group.headerLine);
      } else if (out.length > 0) {
        // Keep later entries from falling into the previous real group.
        out.push("未分组,#genre#");
      }
    }
    for (const entry of kept) out.push(entry.line);
  }
  return `${out.join("\n")}\n`;
}

export function serializePlaylist(parsed, keepEntry) {
  return parsed.format === "m3u"
    ? serializeM3u(parsed, keepEntry)
    : serializeIptv(parsed, keepEntry);
}
