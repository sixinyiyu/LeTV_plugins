// Runs one music plugin in an isolated process with the small host surface the plugins use
// (http, config, crypto/util helpers), then evaluates the configured songs and writes results.
import { createCipheriv, createDecipheriv, createHash, createHmac, constants, publicEncrypt, randomBytes } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [pluginPath, configJson, songsJson, limitsJson, resultPath] = process.argv.slice(2);
if (!pluginPath || !configJson || !songsJson || !limitsJson || !resultPath) {
  throw new Error("usage: music-quality-worker.mjs <plugin> <configJson> <songsJson> <limitsJson> <resultPath>");
}
const pluginConfig = JSON.parse(configJson);
const songs = JSON.parse(songsJson);
const limits = JSON.parse(limitsJson);

function httpError(status, url) {
  const error = new Error(`HTTP ${status} from ${String(url).split("?")[0]}`);
  error.code = "HTTP";
  error.status = status;
  return error;
}

async function hostRequest(options = {}) {
  const url = String(options.url || "");
  if (!/^https?:\/\//i.test(url)) throw new Error(`unsupported URL: ${url}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), limits.httpTimeoutMs ?? 25000);
  try {
    const response = await fetch(url, {
      method: String(options.method || "GET").toUpperCase(),
      headers: options.headers || {},
      body: options.body,
      redirect: options.redirect === "manual" ? "manual" : "follow",
      signal: controller.signal,
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    const headers = Object.fromEntries(response.headers.entries());
    const setCookie = (typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [])
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
    return {
      status: response.status,
      url: response.url || url,
      headers,
      setCookie,
      body: options.responseType === "base64" ? buffer.toString("base64") : buffer.toString("utf8"),
    };
  } finally {
    clearTimeout(timer);
  }
}

globalThis.config = pluginConfig;
globalThis.getUserVariables = () => pluginConfig;
globalThis.http = {
  async request(options = {}) {
    return hostRequest(options);
  },
  async get(url, headers, options = {}) {
    const response = await hostRequest({ ...options, url, headers, method: "GET" });
    if (response.status < 200 || response.status >= 300) throw httpError(response.status, url);
    return response.body;
  },
};

globalThis.util = {
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  },
  hash(algorithm, value) {
    return createHash(String(algorithm || "md5").toLowerCase()).update(String(value)).digest("hex");
  },
  hmac(algorithm, key, value, options = {}) {
    const keyBuf = options.key === "hex" ? Buffer.from(String(key), "hex") : Buffer.from(String(key ?? ""), "utf8");
    return createHmac(String(algorithm || "sha256").toLowerCase(), keyBuf).update(String(value ?? "")).digest("hex");
  },
};

function decodeEncoding(value, encoding = "utf8") {
  const kind = String(encoding || "utf8").toLowerCase();
  if (kind === "base64" || kind === "base64url") return Buffer.from(String(value || ""), "base64");
  if (kind === "hex") return Buffer.from(String(value || ""), "hex");
  if (kind === "latin1" || kind === "binary") return Buffer.from(String(value || ""), "latin1");
  return Buffer.from(String(value || ""), "utf8");
}

function encodeEncoding(buffer, encoding = "base64") {
  const kind = String(encoding || "base64").toLowerCase();
  if (kind === "utf8") return buffer.toString("utf8");
  if (kind === "hex") return buffer.toString("hex");
  if (kind === "latin1" || kind === "binary") return buffer.toString("latin1");
  return buffer.toString("base64");
}

function nodeCipherName(name, keyLength) {
  const raw = String(name || "aes-128-cbc").toLowerCase();
  if (raw === "aes-cbc" || raw === "aes-ecb") {
    const bits = keyLength === 32 ? 256 : keyLength === 24 ? 192 : 128;
    return `aes-${bits}-${raw.endsWith("ecb") ? "ecb" : "cbc"}`;
  }
  return raw;
}

const hostCrypto = {
  randomBytes(size, encoding = "hex") {
    const buffer = randomBytes(Math.max(1, Number(size) || 16));
    if (encoding === "utf8") return buffer.toString("utf8");
    if (encoding === "base64") return buffer.toString("base64");
    return buffer.toString("hex");
  },
  encrypt(options = {}) {
    const encodings = options.encoding || {};
    const key = decodeEncoding(options.key, encodings.key || "utf8");
    const iv = options.iv ? decodeEncoding(options.iv, encodings.iv || "utf8") : null;
    const data = decodeEncoding(options.data, encodings.data || "utf8");
    const cipher = createCipheriv(nodeCipherName(options.cipher, key.length), key, iv);
    const pad = String(options.padding || "").toLowerCase();
    if (pad.startsWith("none")) cipher.setAutoPadding(false);
    else if (pad === "zero") {
      const block = 16;
      const padded = Buffer.alloc(Math.ceil(data.length / block) * block);
      data.copy(padded);
      const zeroCipher = createCipheriv(nodeCipherName(options.cipher, key.length), key, iv);
      zeroCipher.setAutoPadding(false);
      const output = Buffer.concat([zeroCipher.update(padded), zeroCipher.final()]);
      return encodeEncoding(output, encodings.output || "base64");
    }
    const output = Buffer.concat([cipher.update(data), cipher.final()]);
    return encodeEncoding(output, encodings.output || "base64");
  },
  decrypt(options = {}) {
    const encodings = options.encoding || {};
    const key = decodeEncoding(options.key, encodings.key || "utf8");
    const iv = options.iv ? decodeEncoding(options.iv, encodings.iv || "utf8") : null;
    const data = decodeEncoding(options.data, encodings.data || "base64");
    const decipher = createDecipheriv(nodeCipherName(options.cipher, key.length), key, iv);
    if (String(options.padding || "").toLowerCase().startsWith("none")) decipher.setAutoPadding(false);
    const output = Buffer.concat([decipher.update(data), decipher.final()]);
    return encodeEncoding(output, encodings.output || "utf8");
  },
  convert(text, from = "utf8", to = "utf8") {
    return encodeEncoding(decodeEncoding(text, from), to);
  },
  rsaEncrypt(options = {}) {
    const data = Buffer.from(String(options.data || ""), "base64");
    const padding = String(options.padding || "").toLowerCase().includes("oaep")
      ? constants.RSA_PKCS1_OAEP_PADDING
      : constants.RSA_PKCS1_PADDING;
    return publicEncrypt({ key: String(options.publicKey || ""), padding }, data).toString("base64");
  },
};
try {
  Object.assign(globalThis.crypto, hostCrypto);
} catch {
  globalThis.crypto = Object.assign(Object.create(globalThis.crypto || null), hostCrypto);
}

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[\s\-_.,，。!！?？'"“”‘’()（）[\]【】《》<>·]/g, "")
    .trim();
}

function titleScore(expected, candidate) {
  const a = normalize(expected);
  const b = normalize(candidate);
  if (!a || !b) return 0;
  if (a === b) return 60;
  if (a.includes(b) || b.includes(a)) return 35;
  return 0;
}

function artistScore(expected, candidate) {
  const a = normalize(expected);
  const b = normalize(candidate);
  if (!a || !b) return 0;
  if (a === b) return 30;
  if (a.includes(b) || b.includes(a)) return 25;
  const expectedTokens = String(expected || "").split(/[\s/&,，、]+/).map(normalize).filter((part) => part.length >= 2);
  const candidateTokens = String(candidate || "").split(/[\s/&,，、]+/).map(normalize).filter((part) => part.length >= 2);
  return expectedTokens.some((part) => candidateTokens.includes(part) || b.includes(part)) ? 20 : 0;
}

function durationDelta(song, candidate) {
  if (!song.duration || !candidate || typeof candidate.duration !== "number" || candidate.duration <= 0) return null;
  return Math.abs(candidate.duration - song.duration);
}

function pickBest(song, items) {
  let best = null;
  for (const item of items || []) {
    const title = titleScore(song.title, item.title);
    if (title === 0) continue;
    const artist = song.artist ? artistScore(song.artist, item.artist) : 20;
    if (song.artist && artist === 0) continue;
    const delta = durationDelta(song, item);
    const tolerance = Number(song.durationTolerance) || 60;
    const durationPenalty = delta !== null && delta > tolerance ? 30 : 0;
    const score = title + artist - durationPenalty;
    if (!best || score > best.score) best = { item, score, titleScore: title, artistScore: artist, durationDelta: delta };
  }
  if (!best) return null;
  const tolerance = Number(song.durationTolerance) || 60;
  const durationOk = best.durationDelta === null ? null : best.durationDelta <= tolerance;
  return {
    ...best,
    matched: best.titleScore > 0 && (!song.artist || best.artistScore > 0),
    accurate: best.titleScore > 0 && (!song.artist || best.artistScore > 0) && durationOk !== false,
    durationOk,
  };
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function probePlayable(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), limits.probeTimeoutMs ?? 10000);
  try {
    const requestHeaders = { ...headers };
    if (!Object.keys(requestHeaders).some((key) => key.toLowerCase() === "range")) {
      requestHeaders.Range = "bytes=0-1023";
    }
    const response = await fetch(url, { method: "GET", headers: requestHeaders, redirect: "follow", signal: controller.signal });
    const reader = response.body?.getReader();
    let bytes = 0;
    if (reader) {
      const { value } = await reader.read();
      bytes = value?.length ?? 0;
      await reader.cancel().catch(() => {});
    }
    const ok = response.status >= 200 && response.status < 400 && bytes > 0;
    return {
      playable: ok,
      status: response.status,
      contentType: response.headers.get("content-type") || "",
      bytes,
    };
  } catch (error) {
    return { playable: false, error: String(error?.message || error).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

const tempPlugin = path.join(tmpdir(), `letv-music-quality-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.mjs`);
const result = { entries: [], fatal: null };
try {
  await writeFile(tempPlugin, await readFile(pluginPath, "utf8"));
  const module = await import(`${pathToFileURL(tempPlugin).href}?t=${Date.now()}`);
  const music = module.music;
  if (!music || typeof music.search !== "function") throw new Error("plugin does not export music.search");
  for (const song of songs) {
    const entry = {
      song: `${song.title} - ${song.artist || ""}`.trim(),
      searchOk: false,
      matched: false,
      accurate: false,
      durationOk: null,
      candidate: null,
      mediaOk: false,
      playable: false,
      searchMs: 0,
      mediaMs: null,
      probeMs: null,
      error: null,
    };
    const searchStarted = Date.now();
    let page;
    try {
      page = await withTimeout(
        Promise.resolve().then(() => music.search(song.title, 1, "music")),
        limits.searchTimeoutMs ?? 15000,
        "search",
      );
      entry.searchMs = Date.now() - searchStarted;
      const items = Array.isArray(page?.items) ? page.items : [];
      entry.searchOk = items.length > 0;
      if (!entry.searchOk) {
        entry.error = "no search results";
        result.entries.push(entry);
        continue;
      }
      const best = pickBest(song, items);
      if (!best) {
        entry.error = `no matching result (top: ${items[0]?.title || "?"})`;
        result.entries.push(entry);
        continue;
      }
      entry.matched = best.matched;
      entry.accurate = best.accurate;
      entry.durationOk = best.durationOk;
      entry.candidate = {
        title: best.item.title || "",
        artist: best.item.artist || "",
        duration: typeof best.item.duration === "number" ? best.item.duration : null,
        score: best.score,
      };
      if (typeof music.getMediaSource !== "function") {
        entry.error = "plugin does not export music.getMediaSource";
        result.entries.push(entry);
        continue;
      }
      const mediaStarted = Date.now();
      try {
        const resolved = await withTimeout(
          Promise.resolve().then(() => music.getMediaSource(best.item, "standard")),
          limits.mediaTimeoutMs ?? 10000,
          "getMediaSource",
        );
        entry.mediaMs = Date.now() - mediaStarted;
        const url = typeof resolved?.url === "string" ? resolved.url.trim() : "";
        if (!/^https?:\/\//i.test(url)) throw new Error("no http media URL");
        entry.mediaOk = true;
        const probeStarted = Date.now();
        const headerObject = resolved.headers && typeof resolved.headers === "object" ? resolved.headers : {};
        const probe = await probePlayable(url, headerObject);
        entry.probeMs = Date.now() - probeStarted;
        entry.playable = Boolean(probe.playable);
        if (!probe.playable) entry.error = probe.error || `probe HTTP ${probe.status || "?"}`;
      } catch (error) {
        entry.error = String(error?.message || error).slice(0, 200);
      }
    } catch (error) {
      entry.searchMs = Date.now() - searchStarted;
      entry.error = String(error?.message || error).slice(0, 200);
    }
    result.entries.push(entry);
  }
} catch (error) {
  result.fatal = String(error?.stack || error?.message || error).slice(0, 800);
} finally {
  await unlink(tempPlugin).catch(() => {});
  await writeFile(resultPath, JSON.stringify(result), "utf8");
}
