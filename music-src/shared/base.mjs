// Shared low-level helpers for the self-hosted LeTV music adapters.
// These modules are bundled into single-file plugins by scripts/build-music-plugins.mjs.

export function mtvText(value) {
  return value === undefined || value === null ? "" : String(value).trim();
}

export function mtvNumber(value, fallback = 0) {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function mtvInt(value, fallback = 0) {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function mtvObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

export function mtvArray(value) {
  return Array.isArray(value) ? value : [];
}

export function mtvJson(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

export function mtvQuery(params) {
  const parts = [];
  for (const key of Object.keys(params || {})) {
    const value = params[key];
    if (value === undefined || value === null || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length ? `?${parts.join("&")}` : "";
}

export function mtvUtf8Bytes(text) {
  const binary = unescape(encodeURIComponent(String(text ?? "")));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index) & 255;
  return bytes;
}

export function mtvBytesUtf8(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  try {
    return decodeURIComponent(escape(binary));
  } catch (_) {
    return binary;
  }
}

export function mtvBytesBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

export function mtvBase64Bytes(text) {
  const binary = atob(String(text || ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index) & 255;
  return bytes;
}

export function mtvBytesHex(bytes) {
  let out = "";
  for (let index = 0; index < bytes.length; index += 1) out += bytes[index].toString(16).padStart(2, "0");
  return out;
}

export function mtvHexBytes(hex) {
  const text = String(hex || "").replace(/[^0-9a-f]/gi, "");
  const bytes = new Uint8Array(Math.ceil(text.length / 2));
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2) || "0", 16);
  }
  return bytes;
}

export function mtvPad(value, width, char = "0") {
  return String(value ?? "").padStart(width, char);
}

export function mtvConfig() {
  try {
    if (typeof config !== "undefined" && config) return config;
  } catch (_) {
    // fall through to the global object
  }
  const shared = globalThis && globalThis.config;
  return shared && typeof shared === "object" ? shared : {};
}

export function mtvNormalizeQuality(value) {
  const quality = String(value || "standard").toLowerCase();
  return ["low", "standard", "high", "super"].includes(quality) ? quality : "standard";
}

export function mtvNormalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\s\-_.,，。!！?？'"“”‘’()（）[\]【】《》<>·]/g, "")
    .trim();
}

export function mtvNormalizeArtist(value) {
  return String(value ?? "")
    .replace(/\s*\/\s*/g, "/")
    .replace(/[、&]/g, "/")
    .split("/")
    .map((part) => mtvNormalizeText(part))
    .filter(Boolean)
    .sort()
    .join("/");
}

export function mtvFirstHttpUrl(...values) {
  for (const value of values) {
    const text = mtvText(value);
    if (/^https?:\/\//i.test(text)) return text;
  }
  return "";
}

export function mtvHeader(response, name) {
  const wanted = String(name || "").toLowerCase();
  const headers = (response && response.headers) || {};
  for (const key of Object.keys(headers)) {
    if (String(key).toLowerCase() === wanted) return String(headers[key] ?? "");
  }
  return "";
}
