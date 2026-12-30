export function stripJsonComments(input) {
  const chars = [...input];
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && chars[i + 1] === "/") {
      i += 2;
      while (i < chars.length && chars[i] !== "\n" && chars[i] !== "\r") i += 1;
      if (i < chars.length) out += chars[i];
      continue;
    }
    if (ch === "/" && chars[i + 1] === "*") {
      i += 2;
      while (i + 1 < chars.length && !(chars[i] === "*" && chars[i + 1] === "/")) i += 1;
      i = Math.min(i + 1, chars.length - 1);
      continue;
    }
    out += ch;
  }
  return out;
}

export function stripTrailingCommas(input) {
  const chars = [...input];
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < chars.length && /\s/.test(chars[j])) j += 1;
      if (chars[j] === "}" || chars[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

export function parseTvBoxJson(text) {
  const cleaned = stripTrailingCommas(stripJsonComments(String(text).replace(/^\uFEFF/, "")));
  return JSON.parse(cleaned);
}

export function canonicalTvBoxApi(raw) {
  const text = String(raw || "").trim();
  const cut = text.split(/[?#]/, 1)[0];
  try {
    const url = new URL(cut);
    const segments = url.pathname.split("/").filter(Boolean);
    const kept = [...segments];
    const at = kept.findIndex((segment) => segment.toLowerCase() === "at");
    if (at >= 0 && at + 1 < kept.length) kept.splice(at, 2);
    const host = `${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ""}`;
    const pathname = kept.length > 0 ? `/${kept.join("/")}/` : "/";
    return `${url.protocol.toLowerCase()}//${host}${pathname}`;
  } catch {
    return `${text.replace(/\/+$/, "").toLowerCase()}/`;
  }
}

export function extractTvBoxSummary(raw, baseUrl = "") {
  const sites = Array.isArray(raw?.sites) ? raw.sites : [];
  const lives = Array.isArray(raw?.lives) ? raw.lives : [];
  const urls = Array.isArray(raw?.urls) ? raw.urls : [];
  const recognized = new Map();
  let livesTotal = 0;
  const liveUrls = new Set();

  for (const site of sites) {
    if (!site || typeof site !== "object") continue;
    const kind = Number(site.type);
    if (kind !== 0 && kind !== 1) continue;
    const api = typeof site.api === "string" ? site.api.trim() : "";
    if (!/^https?:\/\//i.test(api)) continue;
    const key = canonicalTvBoxApi(api);
    if (!recognized.has(key)) recognized.set(key, { name: String(site.name || "").trim(), api, type: kind });
  }

  for (const live of lives) {
    if (!live || typeof live !== "object") continue;
    const rawUrl = typeof live.url === "string" ? live.url.trim() : "";
    if (!rawUrl) continue;
    let resolved;
    try {
      resolved = new URL(rawUrl, baseUrl || undefined).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(resolved)) continue;
    livesTotal += 1;
    const key = resolved.split("#", 1)[0];
    liveUrls.add(key);
  }

  return {
    sitesTotal: sites.length,
    sitesRecognized: recognized.size,
    livesTotal,
    livesUnique: liveUrls.size,
    storeUrls: urls.length,
  };
}
