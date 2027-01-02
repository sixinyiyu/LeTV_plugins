// Audio URL helpers: extension/format inference, magic-byte checks and small Range probes.
import { mtvBase64Bytes, mtvHeader, mtvJson, mtvNumber, mtvText } from "./base.mjs";
import { mtvGetResponse, mtvResponseText } from "./net.mjs";

export const mtvMinimumAudioBytes = 131072;
export const mtvTrialPreviewSizes = [252992, 208879];

export function mtvExtFromUrl(link) {
  let low = String(link || "").trim().toLowerCase();
  const query = low.search(/[?#]/);
  if (query >= 0) low = low.slice(0, query);
  for (const ext of ["flac", "mp3", "m4a", "ogg", "wav", "ape"]) {
    if (low.endsWith(`.${ext}`)) return ext;
  }
  return "";
}

export function mtvExtFromContentType(value) {
  const type = String(value || "").toLowerCase();
  if (type.includes("flac")) return "flac";
  if (type.includes("mpeg") || type.includes("mp3")) return "mp3";
  if (type.includes("mp4") || type.includes("m4a")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  if (type.includes("wav")) return "wav";
  return "";
}

export function mtvIsTrialSize(totalBytes) {
  return totalBytes > 0 && (totalBytes < mtvMinimumAudioBytes || mtvTrialPreviewSizes.includes(totalBytes));
}

export function mtvRangeTotal(contentRange) {
  const text = String(contentRange || "");
  const slash = text.lastIndexOf("/");
  if (slash < 0) return -1;
  const tail = text.slice(slash + 1).trim();
  if (!/^\d+$/.test(tail)) return -1;
  const total = Number.parseInt(tail, 10);
  return Number.isFinite(total) ? total : -1;
}

export function mtvAudioMagicOk(bytes, wantFlac) {
  if (!bytes || bytes.length < 4) return false;
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) return true; // fLaC
  if (wantFlac) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true; // ID3
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return true; // OggS
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return true; // RIFF
  if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return true; // ftyp
  if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return true; // MP3 frame sync
  return false;
}

/**
 * Probes a media URL with a small Range request. Returns { ok, total, bytes, contentType } without
 * downloading whole tracks. Servers that ignore Range return a full body, in which case the body
 * length is used as the real total length.
 */
export async function mtvProbeLink(url, headers = {}, options = {}) {
  const target = mtvText(url);
  if (!/^https?:\/\//i.test(target)) return { ok: false, reason: "invalid_url" };
  const wantFlac = Boolean(options.wantFlac || mtvExtFromUrl(target) === "flac");
  const requestOptions = { responseType: "base64" };
  if (Number(options.timeoutMs) > 0) requestOptions.timeoutMs = Number(options.timeoutMs);
  try {
    const response = await mtvGetResponse(target, { ...headers, Range: "bytes=0-63" }, requestOptions);
    if (!response || response.status < 200 || response.status >= 400) {
      return { ok: false, status: response ? response.status : 0, reason: "http" };
    }
    const encoded = mtvResponseText(response);
    const bytes = encoded ? mtvBase64Bytes(encoded) : new Uint8Array(0);
    const contentType = mtvHeader(response, "content-type");
    let total = -1;
    if (response.status === 206) {
      total = mtvRangeTotal(mtvHeader(response, "content-range"));
    }
    if (total < 0) {
      const contentLength = Number.parseInt(mtvHeader(response, "content-length"), 10);
      total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : bytes.length;
    }
    if (mtvIsTrialSize(total)) return { ok: false, total, status: response.status, reason: "too_small" };
    if (!mtvAudioMagicOk(bytes, wantFlac)) return { ok: false, total, status: response.status, reason: "bad_magic" };
    const extFromContentType = mtvExtFromContentType(contentType);
    if (options.requireExt && !mtvExtFromUrl(target) && !extFromContentType) {
      return { ok: false, total, status: response.status, reason: "unknown_ext" };
    }
    return { ok: true, total, status: response.status, contentType, ext: mtvExtFromUrl(target) || extFromContentType || (wantFlac ? "flac" : "") };
  } catch (error) {
    return { ok: false, reason: error && error.message ? error.message : "probe_failed" };
  }
}

/** Parses strings like "43.64MB", "999.06Kb", "1.5 GB" into bytes. */
export function mtvParseSizeText(raw) {
  const text = String(raw ?? "").trim().toLowerCase().replace(/,/g, "");
  const matched = text.match(/^(\d+(?:\.\d+)?)\s*(gb|mb|kb|b)?$/);
  if (!matched) return 0;
  const value = Number.parseFloat(matched[1]);
  if (!Number.isFinite(value)) return 0;
  const unit = matched[2] || "b";
  const factor = unit === "gb" ? 1073741824 : unit === "mb" ? 1048576 : unit === "kb" ? 1024 : 1;
  return Math.floor(value * factor);
}

/** Resolves a redirect endpoint to its Location (never downloading the full body). */
export async function mtvRedirectTarget(url, headers = {}, options = {}) {
  try {
    const response = await mtvGetResponse(url, headers, { ...options, redirect: "manual" });
    const location = mtvHeader(response, "location");
    if (/^https?:\/\//i.test(location) && location !== url) return location;
    const body = (await mtvResponseText(response)).trim();
    if (body.startsWith("{")) {
      const obj = mtvJson(body);
      const target = mtvText(obj && obj.url);
      if (/^https?:\/\//i.test(target) && target !== url) return target;
    }
  } catch (_) {
    // fall through
  }
  return "";
}

export function mtvSizeTextFromBytes(bytes) {
  const size = mtvNumber(bytes, 0);
  if (size <= 0) return "";
  if (size >= 1073741824) return `${(size / 1073741824).toFixed(2)} GB`;
  if (size >= 1048576) return `${(size / 1048576).toFixed(2)} MB`;
  return `${Math.floor(size / 1024)} KB`;
}
