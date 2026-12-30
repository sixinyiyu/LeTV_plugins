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

export function parseM3u(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headerLines = [];
  const entries = [];
  let pending = null;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (/^#EXTINF:/i.test(line)) {
      pending = { lines: [line], headers: {} };
      continue;
    }

    if (pending) {
      if (line.startsWith("#")) {
        pending.lines.push(line);
        if (/^#EXTVLCOPT:/i.test(line)) parseVlcOption(line, pending.headers);
        continue;
      }
      if (isLiveUrl(line)) {
        entries.push({ url: line, lines: [...pending.lines, line], headers: { ...pending.headers } });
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
  let current = { headerLine: null, entries: [] };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;

    if (line.includes(",#genre#")) {
      if (current.headerLine !== null || current.entries.length > 0) groups.push(current);
      current = { headerLine: line, entries: [] };
      continue;
    }

    const comma = line.indexOf(",");
    if (comma <= 0) continue;
    const name = line.slice(0, comma).trim();
    const url = line.slice(comma + 1).trim();
    if (!name || !isLiveUrl(url)) continue;
    current.entries.push({ name, url, line, headers: {} });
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
    if (group.headerLine) out.push(group.headerLine);
    for (const entry of kept) out.push(entry.line);
  }
  return `${out.join("\n")}\n`;
}

export function serializePlaylist(parsed, keepEntry) {
  return parsed.format === "m3u"
    ? serializeM3u(parsed, keepEntry)
    : serializeIptv(parsed, keepEntry);
}
