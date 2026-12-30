// MusicFree plugin subscription helpers: extract metadata from an upstream plugin script and
// wrap it as a LeTV music plugin (`// ==LeTVPlugin==` manifest + `export const music`).
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import zlib from "node:zlib";

const namePattern = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_EMBED_BYTES = 500 * 1024;
const MAX_GENERATED_BYTES = 510 * 1024;
const TINY_INFLATE_SOURCE = readFileSync(new URL("./tiny-inflate.js", import.meta.url), "utf8")
  .replace(/\n?module\.exports\s*=\s*tinf_uncompress;?\s*$/, "");

export function sha256Hex(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

export function versionNumber(version) {
  const parts = String(version ?? "")
    .split(/[^0-9]+/)
    .filter(Boolean)
    .map((part) => Number(part));
  if (parts.length === 0 || parts.some((part) => !Number.isFinite(part))) return 1;
  const [major = 0, minor = 0, patch = 0] = parts;
  const value = major * 1_000_000 + minor * 1_000 + patch;
  return Math.max(1, Math.min(0xffffffff, Math.floor(value)));
}

function stubModule() {
  const fn = function () {
    return stubModule();
  };
  return new Proxy(fn, {
    get(_target, property) {
      if (property === Symbol.toPrimitive || property === "toString") return () => "";
      if (property === "then") return undefined;
      return stubModule();
    },
    apply() {
      return stubModule();
    },
    construct() {
      return stubModule();
    },
  });
}

/** Reads the metadata a MusicFree plugin exports without giving it host objects or network access. */
export function extractMusicFreeMeta(source, fallback = {}) {
  const module = { exports: {} };
  const sandbox = {
    module,
    exports: module.exports,
    require: () => stubModule(),
    console: { log() {}, info() {}, warn() {}, error() {}, debug() {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { timeout: 3000, filename: fallback.filename ?? "musicfree-plugin.js" });
  const exported = module.exports;
  if (!exported || typeof exported !== "object") throw new Error("MusicFree plugin has no exports");

  const platform = String(exported.platform ?? fallback.platform ?? "").trim().toLowerCase();
  if (!platform || !/^[a-z0-9._-]+$/.test(platform)) {
    throw new Error(`invalid MusicFree platform: ${JSON.stringify(exported.platform)}`);
  }
  const name = String(exported.name ?? fallback.name ?? platform).trim() || platform;
  const description = String(exported.description ?? fallback.description ?? "").trim() || `由 MusicFree 插件 ${name} 自动转换`;
  const functionNames = ["getAlbumInfo", "getArtistWorks", "getTopLists", "getTopListDetail", "getLyric"];
  const capabilities = {};
  for (const name of functionNames) capabilities[name] = typeof exported[name] === "function";
  return {
    platform,
    name,
    version: String(exported.version ?? fallback.version ?? "1"),
    description,
    userVariables: Array.isArray(exported.userVariables) ? exported.userVariables : [],
    supportedQualities: Array.isArray(exported.supportedQualities)
      ? exported.supportedQualities.map((item) => String(item))
      : [],
    supportedSearchType: Array.isArray(exported.supportedSearchType)
      ? exported.supportedSearchType.map((item) => String(item))
      : [],
    capabilities,
  };
}

function fieldsFromUserVariables(variables) {
  const fields = [];
  const seen = new Set();
  for (const item of variables ?? []) {
    const name = String(item?.key ?? "").trim();
    if (!namePattern.test(name) || seen.has(name)) continue;
    seen.add(name);
    const label = String(item?.name ?? "").trim() || name;
    const hint = String(item?.hint ?? "").trim();
    const secret = /cookie|token|auth|credential|password|密码|凭据|票据|key/i.test(`${label} ${hint}`);
    fields.push({
      name,
      kind: secret ? "secret" : "text",
      label,
      optional: true,
    });
  }
  return fields;
}

function manifestBlock(manifest) {
  const lines = JSON.stringify(manifest, null, 2).split("\n");
  return ["// ==LeTVPlugin==", ...lines.map((line) => `// ${line}`), "// ==/LeTVPlugin=="];
}

function runtimeLines() {
  return [
    "// ---- LeTV host compatibility layer for MusicFree plugins ----",
    "function __mfBinary(bytes) {",
    "  let text = \"\";",
    "  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);",
    "  return text;",
    "}",
    "function __mfBinaryToUtf8(binary) {",
    "  try { return decodeURIComponent(escape(binary)); } catch (_) { return binary; }",
    "}",
    "function __mfUtf8Bytes(text) {",
    "  const binary = unescape(encodeURIComponent(String(text)));",
    "  const bytes = new Uint8Array(binary.length);",
    "  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 255;",
    "  return bytes;",
    "}",
    "function __mfHexBytes(hex) {",
    "  const text = String(hex || \"\").replace(/[^0-9a-f]/gi, \"\");",
    "  const bytes = new Uint8Array(Math.ceil(text.length / 2));",
    "  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2) || \"0\", 16);",
    "  return bytes;",
    "}",
    "function __mfBase64Bytes(text) {",
    "  const binary = atob(String(text || \"\"));",
    "  const bytes = new Uint8Array(binary.length);",
    "  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 255;",
    "  return bytes;",
    "}",
    "function __mfBytesToBase64(bytes) {",
    "  let binary = \"\";",
    "  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);",
    "  return btoa(binary);",
    "}",
    "function __mfArrayBuffer(bytes) {",
    "  return bytes.buffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength",
    "    ? bytes.buffer",
    "    : bytes.slice().buffer;",
    "}",
    "function __mfEncode(value) { return encodeURIComponent(String(value)); }",
    "function __mfParamString(params, prefix) {",
    "  const parts = [];",
    "  if (params === undefined || params === null) return \"\";",
    "  if (typeof params === \"string\") return params;",
    "  for (const key of Object.keys(params)) {",
    "    const value = params[key];",
    "    if (value === undefined || value === null) continue;",
    "    const name = prefix ? prefix + \"[\" + key + \"]\" : key;",
    "    if (Array.isArray(value)) {",
    "      for (const item of value) parts.push(__mfEncode(name + \"[]\") + \"=\" + __mfEncode(item));",
    "    } else if (typeof value === \"object\") {",
    "      const nested = __mfParamString(value, name);",
    "      if (nested) parts.push(nested);",
    "    } else {",
    "      parts.push(__mfEncode(name) + \"=\" + __mfEncode(value));",
    "    }",
    "  }",
    "  return parts.join(\"&\");",
    "}",
    "function __mfBuildUrl(baseURL, url, params, paramsSerializer) {",
    "  let target = String(url || \"\");",
    "  if (baseURL && !/^https?:\\/\\//i.test(target)) {",
    "    target = String(baseURL).replace(/\\/$/, \"\") + \"/\" + target.replace(/^\\//, \"\");",
    "  }",
    "  if (params !== undefined && params !== null) {",
    "    const query = typeof paramsSerializer === \"function\" ? paramsSerializer(params) : __mfParamString(params, \"\");",
    "    if (query) target += (target.includes(\"?\") ? \"&\" : \"?\") + query;",
    "  }",
    "  return target;",
    "}",
    "function __mfHeaders(defaultHeaders, configHeaders) {",
    "  const out = {};",
    "  function add(source) {",
    "    if (!source || typeof source !== \"object\") return;",
    "    for (const key of Object.keys(source)) {",
    "      const value = source[key];",
    "      if (value === undefined || value === null || typeof value === \"object\") continue;",
    "      out[key] = String(value);",
    "    }",
    "  }",
    "  if (defaultHeaders) { add(defaultHeaders.common); add(defaultHeaders); }",
    "  if (configHeaders) { add(configHeaders.common); add(configHeaders); }",
    "  return out;",
    "}",
    "function __mfBody(data, headers) {",
    "  if (data === undefined || data === null) return undefined;",
    "  if (typeof data === \"string\") return data;",
    "  if (typeof data === \"object\") {",
    "    const type = Object.keys(headers).find((key) => key.toLowerCase() === \"content-type\");",
    "    const contentType = type ? String(headers[type]).toLowerCase() : \"\";",
    "    if (contentType.includes(\"application/x-www-form-urlencoded\")) return __mfParamString(data, \"\");",
    "    if (!type) headers[\"Content-Type\"] = \"application/json\";",
    "    return JSON.stringify(data);",
    "  }",
    "  return String(data);",
    "}",
    "function __mfAxiosError(message, config, response) {",
    "  const error = new Error(message);",
    "  error.config = config;",
    "  error.response = response;",
    "  error.isAxiosError = true;",
    "  return error;",
    "}",
    "function __mfCreateAxios(baseDefaults) {",
    "  const defaults = baseDefaults || {};",
    "  const requestInterceptors = [];",
    "  const responseInterceptors = [];",
    "  function instance(configOrUrl, maybeConfig) {",
    "    const config = typeof configOrUrl === \"string\"",
    "      ? Object.assign({}, maybeConfig || {}, { url: configOrUrl })",
    "      : Object.assign({}, configOrUrl || {});",
    "    config.headers = __mfHeaders(defaults.headers, config.headers);",
    "    config.baseURL = config.baseURL || defaults.baseURL || \"\";",
    "    let chain = Promise.resolve(config);",
    "    for (const interceptor of requestInterceptors) {",
    "      if (typeof interceptor === \"function\") chain = chain.then(interceptor);",
    "    }",
    "    chain = chain.then((resolved) => {",
    "      const cfg = resolved || config;",
    "      const target = __mfBuildUrl(cfg.baseURL, cfg.url, cfg.params, cfg.paramsSerializer);",
    "      const method = String(cfg.method || defaults.method || \"GET\").toUpperCase();",
    "      const body = __mfBody(cfg.data, cfg.headers);",
    "      const options = { url: target, method: method, headers: cfg.headers };",
    "      if (body !== undefined) options.body = body;",
    "      if (cfg.responseType === \"arraybuffer\" || cfg.responseType === \"blob\") options.responseType = \"base64\";",
    "      return http.request(options).then((raw) => {",
    "        let data = raw.body;",
    "        if (cfg.responseType === \"arraybuffer\" || cfg.responseType === \"blob\") {",
    "          data = __mfArrayBuffer(__mfBase64Bytes(raw.body));",
    "        } else if (cfg.responseType !== \"text\" && cfg.transformResponse !== false) {",
    "          if (typeof data === \"string\") {",
    "            try { data = JSON.parse(data); } catch (_) { /* keep text */ }",
    "          }",
    "        }",
    "        const response = {",
    "          data: data, status: raw.status, statusText: String(raw.status),",
    "          headers: raw.headers || {}, config: cfg, request: {},",
    "        };",
    "        const validate = typeof cfg.validateStatus === \"function\"",
    "          ? cfg.validateStatus",
    "          : function (status) { return status >= 200 && status < 300; };",
    "        if (!validate(response.status)) {",
    "          throw __mfAxiosError(\"Request failed with status code \" + response.status, cfg, response);",
    "        }",
    "        return response;",
    "      }).catch((error) => {",
    "        if (error && error.isAxiosError) throw error;",
    "        throw __mfAxiosError(error && error.message ? error.message : String(error), cfg, error && error.response);",
    "      });",
    "    });",
    "    for (const pair of responseInterceptors) {",
    "      chain = chain.then(pair[0], pair[1]);",
    "    }",
    "    return chain;",
    "  }",
    "  instance.defaults = defaults;",
    "  instance.interceptors = {",
    "    request: { use(fulfilled) { requestInterceptors.push(fulfilled); return requestInterceptors.length - 1; } },",
    "    response: { use(fulfilled, rejected) { responseInterceptors.push([fulfilled, rejected]); return responseInterceptors.length - 1; } },",
    "  };",
    "  instance.request = instance;",
    "  instance.get = function (url, config) { return instance(url, Object.assign({}, config || {}, { method: \"GET\" })); };",
    "  instance.delete = function (url, config) { return instance(url, Object.assign({}, config || {}, { method: \"DELETE\" })); };",
    "  instance.head = function (url, config) { return instance(url, Object.assign({}, config || {}, { method: \"HEAD\" })); };",
    "  instance.post = function (url, data, config) { return instance(url, Object.assign({}, config || {}, { data: data, method: \"POST\" })); };",
    "  instance.put = function (url, data, config) { return instance(url, Object.assign({}, config || {}, { data: data, method: \"PUT\" })); };",
    "  instance.patch = function (url, data, config) { return instance(url, Object.assign({}, config || {}, { data: data, method: \"PATCH\" })); };",
    "  instance.create = function (more) {",
    "    const options = more || {};",
    "    return __mfCreateAxios(Object.assign({}, defaults, options, {",
    "      headers: Object.assign({}, defaults.headers || {}, options.headers || {}),",
    "    }));",
    "  };",
    "  instance.all = function (promises) { return Promise.all(promises); };",
    "  instance.spread = function (callback) { return function (values) { return callback.apply(null, values); }; };",
    "  instance.isAxiosError = function (error) { return !!(error && error.isAxiosError); };",
    "  return instance;",
    "}",
    "const __mfAxios = __mfCreateAxios({});",
    "",
    "function __mfWordArray(bytes) {",
    "  return {",
    "    __mfBytes: bytes,",
    "    sigBytes: bytes.length,",
    "    length: bytes.length,",
    "    toString(encoding) {",
    "      if (encoding === __mfCryptoJS.enc.Base64) return btoa(__mfBinary(bytes));",
    "      if (encoding === __mfCryptoJS.enc.Utf8) return __mfBinaryToUtf8(__mfBinary(bytes));",
    "      if (encoding === __mfCryptoJS.enc.Latin1) return __mfBinary(bytes);",
    "      let hex = \"\";",
    "      for (let i = 0; i < bytes.length; i++) hex += (bytes[i] < 16 ? \"0\" : \"\") + bytes[i].toString(16);",
    "      return hex;",
    "    },",
    "  };",
    "}",
    "function __mfBytesOf(value, encoding) {",
    "  if (value && value.__mfBytes) return value.__mfBytes;",
    "  if (encoding === __mfCryptoJS.enc.Hex) return __mfHexBytes(value);",
    "  if (encoding === __mfCryptoJS.enc.Base64) return __mfBase64Bytes(value);",
    "  if (encoding === __mfCryptoJS.enc.Latin1) {",
    "    const text = String(value ?? \"\");",
    "    const bytes = new Uint8Array(text.length);",
    "    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 255;",
    "    return bytes;",
    "  }",
    "  return __mfUtf8Bytes(value ?? \"\");",
    "}",
    "function __mfHash(algorithm, value) {",
    "  const bytes = __mfBytesOf(value);",
    "  const hex = util.hash(algorithm, __mfBytesToBase64(bytes), { input: \"base64\", output: \"hex\" });",
    "  return __mfWordArray(__mfHexBytes(hex));",
    "}",
    "function __mfHmac(algorithm, value, key) {",
    "  const bytes = __mfBytesOf(value);",
    "  const keyBytes = __mfBytesOf(key);",
    "  const hex = util.hmac(algorithm, __mfBytesToBase64(keyBytes), __mfBytesToBase64(bytes), {",
    "    key: \"base64\", input: \"base64\", output: \"hex\",",
    "  });",
    "  return __mfWordArray(__mfHexBytes(hex));",
    "}",
    "const __mfCryptoJS = {",
    "  MD5(value) { return __mfHash(\"md5\", value); },",
    "  SHA1(value) { return __mfHash(\"sha1\", value); },",
    "  SHA256(value) { return __mfHash(\"sha256\", value); },",
    "  SHA384(value) { return __mfHash(\"sha384\", value); },",
    "  SHA512(value) { return __mfHash(\"sha512\", value); },",
    "  HmacMD5(value, key) { return __mfHmac(\"md5\", value, key); },",
    "  HmacSHA1(value, key) { return __mfHmac(\"sha1\", value, key); },",
    "  HmacSHA256(value, key) { return __mfHmac(\"sha256\", value, key); },",
    "  HmacSHA512(value, key) { return __mfHmac(\"sha512\", value, key); },",
    "  enc: {",
    "    Hex: { parse: (text) => __mfWordArray(__mfHexBytes(text)), stringify: (word) => word.toString() },",
    "    Base64: { parse: (text) => __mfWordArray(__mfBase64Bytes(text)), stringify: (word) => word.toString(__mfCryptoJS.enc.Base64) },",
    "    Utf8: { parse: (text) => __mfWordArray(__mfUtf8Bytes(text)), stringify: (word) => word.toString(__mfCryptoJS.enc.Utf8) },",
    "    Latin1: { parse: (text) => __mfWordArray(__mfBytesOf(text, __mfCryptoJS.enc.Latin1)), stringify: (word) => word.toString(__mfCryptoJS.enc.Latin1) },",
    "  },",
    "  lib: { WordArray: { create: (bytes) => __mfWordArray(bytes && bytes.__mfBytes ? bytes.__mfBytes : __mfUtf8Bytes(bytes || \"\")) } },",
    "};",
    "function __mfHeDecode(text) {",
    "  return String(text ?? \"\")",
    "    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))",
    "    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))",
    "    .replace(/&nbsp;/gi, \" \")",
    "    .replace(/&quot;/gi, \"\\\"\")",
    "    .replace(/&apos;|&#39;/gi, \"'\")",
    "    .replace(/&lt;/gi, \"<\")",
    "    .replace(/&gt;/gi, \">\")",
    "    .replace(/&amp;/gi, \"&\");",
    "}",
    "function __mfRequire(name) {",
    "  if (name === \"axios\") return __mfAxios;",
    "  if (name === \"crypto-js\") return __mfCryptoJS;",
    "  if (name === \"he\") return { decode: __mfHeDecode };",
    "  throw new Error(\"MusicFree plugin requires unsupported module: \" + name);",
    "}",
    "if (typeof globalThis !== \"undefined\") {",
    "  if (typeof globalThis.axios === \"undefined\") globalThis.axios = __mfAxios;",
    "  if (typeof globalThis.getUserVariables !== \"function\") {",
    "    globalThis.getUserVariables = function () {",
    "      return typeof config !== \"undefined\" ? config : {};",
    "    };",
    "  }",
    "  if (typeof globalThis.setTimeout !== \"function\") {",
    "    globalThis.setTimeout = function (fn) { Promise.resolve().then(fn); return 0; };",
    "    globalThis.clearTimeout = function () {};",
    "  }",
    "  if (typeof globalThis.Buffer === \"undefined\") {",
    "    globalThis.Buffer = {",
    "      from(value, encoding) {",
    "        if (value && value.__mfBytes) return value;",
    "        return __mfWordArray(__mfBytesOf(value, encoding === \"base64\" ? __mfCryptoJS.enc.Base64 : encoding === \"hex\" ? __mfCryptoJS.enc.Hex : undefined));",
    "      },",
    "      isBuffer(value) { return !!(value && value.__mfBytes); },",
    "    };",
    "  }",
    "}",
  ];
}

function adapterLines(capabilities = {}) {
  const conditional = (name, symbol) =>
    capabilities[name] ? [`if (${symbol}) __mfMusic.${name} = ${name};`] : [];
  return [
    "// ---- LeTV music adapter ----",
    "const __mfQualityPreferences = {",
    "  low: [\"96k\", \"128k\"],",
    "  standard: [\"192k\", \"128k\", \"320k\"],",
    "  high: [\"320k\", \"flac\", \"192k\"],",
    "  super: [\"flac24bit\", \"hires\", \"master\", \"atmos\", \"flac\", \"320k\"],",
    "};",
    "function __mfPickQuality(mf, quality) {",
    "  const supported = Array.isArray(mf.supportedQualities)",
    "    ? mf.supportedQualities.map((item) => String(item))",
    "    : [];",
    "  const requested = String(quality || \"standard\").toLowerCase();",
    "  if (supported.length === 0) return requested === \"low\" ? \"128k\" : requested === \"standard\" ? \"192k\" : requested === \"high\" ? \"320k\" : \"flac\";",
    "  const preferences = __mfQualityPreferences[requested] || __mfQualityPreferences.standard;",
    "  for (const preference of preferences) {",
    "    if (supported.includes(preference)) return preference;",
    "  }",
    "  if (requested === \"low\") return supported[0];",
    "  if (requested === \"super\") return supported[supported.length - 1];",
    "  return supported[Math.min(1, supported.length - 1)];",
    "}",
    "function __mfToLeTVItem(item) {",
    "  if (!item || typeof item !== \"object\") return null;",
    "  const id = item.id != null ? String(item.id) : \"\";",
    "  const title = String(item.title ?? item.name ?? id).trim();",
    "  if (!id || !title) return null;",
    "  const out = { id: id, title: title };",
    "  if (item.artist != null) out.artist = String(item.artist);",
    "  if (item.album != null) out.album = String(item.album);",
    "  const artwork = item.artwork ?? item.avatar ?? item.coverImg ?? item.picUrl;",
    "  if (artwork != null) out.artwork = String(artwork);",
    "  if (item.duration != null) out.duration = item.duration;",
    "  out.extra = { __musicfree: item };",
    "  return out;",
    "}",
    "function __mfFromLeTV(item) {",
    "  if (item && item.extra && item.extra.__musicfree && typeof item.extra.__musicfree === \"object\") {",
    "    return item.extra.__musicfree;",
    "  }",
    "  return item;",
    "}",
    "function __mfPage(result) {",
    "  if (!result) return { items: [], hasMore: false };",
    "  const list = Array.isArray(result)",
    "    ? result",
    "    : Array.isArray(result.data) ? result.data",
    "    : Array.isArray(result.items) ? result.items",
    "    : Array.isArray(result.musicList) ? result.musicList",
    "    : [];",
    "  const items = [];",
    "  for (const item of list) {",
    "    const mapped = __mfToLeTVItem(item);",
    "    if (mapped) items.push(mapped);",
    "  }",
    "  let hasMore = false;",
    "  if (typeof result.isEnd === \"boolean\") hasMore = !result.isEnd;",
    "  else if (typeof result.hasMore === \"boolean\") hasMore = result.hasMore;",
    "  return { items: items, hasMore: hasMore };",
    "}",
    "async function search(keyword, page, kind) {",
    "  const mf = await __mfLoad();",
    "  const requested = [\"music\", \"album\", \"artist\"].includes(String(kind)) ? String(kind) : \"music\";",
    "  const supported = Array.isArray(mf.supportedSearchType) ? mf.supportedSearchType : [\"music\"];",
    "  const type = supported.includes(requested) ? requested : supported.includes(\"music\") ? \"music\" : supported[0] || requested;",
    "  const result = await mf.search(String(keyword ?? \"\"), Math.max(1, Number(page) || 1), type);",
    "  return __mfPage(result);",
    "}",
    "async function getMediaSource(item, quality) {",
    "  const mf = await __mfLoad();",
    "  const raw = __mfFromLeTV(item);",
    "  const result = await mf.getMediaSource(raw, __mfPickQuality(mf, quality));",
    "  if (!result || typeof result.url !== \"string\" || !/^https?:\\/\\//i.test(result.url)) {",
    "    throw new Error(\"MusicFree plugin returned no playable URL\");",
    "  }",
    "  return {",
    "    url: result.url,",
    "    headers: result.headers && typeof result.headers === \"object\" ? result.headers : undefined,",
    "  };",
    "}",
    "async function getAlbumInfo(item) {",
    "  const mf = await __mfLoad();",
    "  if (typeof mf.getAlbumInfo !== \"function\") return null;",
    "  const result = await mf.getAlbumInfo(__mfFromLeTV(item));",
    "  const page = __mfPage(result);",
    "  return result && result.albumItem ? Object.assign({ albumItem: result.albumItem }, page, { items: page.items }) : page;",
    "}",
    "async function getArtistWorks(item, page) {",
    "  const mf = await __mfLoad();",
    "  if (typeof mf.getArtistWorks !== \"function\") return null;",
    "  return __mfPage(await mf.getArtistWorks(__mfFromLeTV(item), Math.max(1, Number(page) || 1)));",
    "}",
    "async function getTopLists() {",
    "  const mf = await __mfLoad();",
    "  if (typeof mf.getTopLists !== \"function\") return [];",
    "  const groups = await mf.getTopLists();",
    "  if (!Array.isArray(groups)) return [];",
    "  return groups.map((group) => {",
    "    const items = [];",
    "    for (const item of Array.isArray(group && group.data) ? group.data : Array.isArray(group && group.items) ? group.items : []) {",
    "      const mapped = __mfToLeTVItem(item);",
    "      if (mapped) items.push(mapped);",
    "    }",
    "    return { title: group && group.title, items: items };",
    "  });",
    "}",
    "async function getTopListDetail(item) {",
    "  const mf = await __mfLoad();",
    "  if (typeof mf.getTopListDetail !== \"function\") return null;",
    "  return __mfPage(await mf.getTopListDetail(__mfFromLeTV(item)));",
    "}",
    "async function getLyric(item) {",
    "  const mf = await __mfLoad();",
    "  if (typeof mf.getLyric !== \"function\") return null;",
    "  const result = await mf.getLyric(__mfFromLeTV(item));",
    "  if (!result || typeof result !== \"object\") return null;",
    "  const rawLrc = result.rawLrc ?? result.lrc;",
    "  if (!rawLrc && !result.translation) return null;",
    "  const lyric = {};",
    "  if (rawLrc != null) lyric.rawLrc = String(rawLrc);",
    "  if (result.translation != null) lyric.translation = String(result.translation);",
    "  return lyric;",
    "}",
    "const __mfMusic = { search: search, getMediaSource: getMediaSource };",
    ...conditional("getAlbumInfo", "true"),
    ...conditional("getArtistWorks", "true"),
    ...conditional("getTopLists", "true"),
    ...conditional("getTopListDetail", "true"),
    ...conditional("getLyric", "true"),
    "export const music = __mfMusic;",
  ];
}

export function buildLeTVPlugin(meta, source, sourceInfo) {
  const manifest = {
    id: sourceInfo.pluginId,
    name: meta.name,
    version: versionNumber(meta.version),
    api: 2,
    provides: ["music"],
    description: meta.description,
    hosts: ["*"],
  };
  const fields = fieldsFromUserVariables(meta.userVariables);
  if (fields.length > 0) manifest.fields = fields;

  const head = [
    ...manifestBlock(manifest),
    "",
    "// @generated by scripts/sync-music.mjs. Do not edit by hand.",
    `// MusicFree source: ${sourceInfo.sourceId} | ${meta.platform} ${meta.version}`,
    `// Upstream: ${sourceInfo.upstream}`,
    "",
    ...runtimeLines(),
    "",
  ];
  const loadLines = [
    "let __mfInstance = __mfModule.exports;",
    "async function __mfLoad() {",
    "  if (!__mfInstance || typeof __mfInstance !== \"object\") throw new Error(\"MusicFree plugin has no exports\");",
    "  return __mfInstance;",
    "}",
    "",
    ...adapterLines(meta.capabilities),
    "",
  ];
  const embeddedBody = [
    "const __mfModule = { exports: {} };",
    "(function (module, exports, require) {",
    source,
    "})(__mfModule, __mfModule.exports, __mfRequire);",
    "",
    ...loadLines,
  ];
  const embedded = [...head, ...embeddedBody].join("\n");
  if (Buffer.byteLength(embedded, "utf8") <= MAX_EMBED_BYTES) return embedded;

  // LeTV caps a downloaded plugin script at 512 KB. Keep big converted scripts self-contained
  // by embedding the upstream source as raw DEFLATE + base64 and inflating it at load time.
  const rawBytes = Buffer.from(source, "utf8");
  const compressed = zlib.deflateRawSync(rawBytes, { level: 9 }).toString("base64");
  const compressedBody = [
    "const __mfInflate = (function () {",
    ...TINY_INFLATE_SOURCE.split("\n"),
    "  return tinf_uncompress;",
    "})();",
    `const __mfCompressed = ${JSON.stringify(compressed)};`,
    `const __mfRawLength = ${rawBytes.length};`,
    "const __mfDecoded = __mfInflate(__mfBase64Bytes(__mfCompressed), new Uint8Array(__mfRawLength));",
    "const __mfSource = __mfBinaryToUtf8(__mfBinary(__mfDecoded));",
    "const __mfModule = { exports: {} };",
    "const __mfFactory = new Function(\"module\", \"exports\", \"require\", __mfSource);",
    "__mfFactory(__mfModule, __mfModule.exports, __mfRequire);",
    "",
    ...loadLines,
  ];
  const generated = [...head, "// Source bytes are deflate-compressed to fit the plugin download limit.", ...compressedBody].join("\n");
  if (Buffer.byteLength(generated, "utf8") > MAX_GENERATED_BYTES) {
    throw new Error(`converted plugin is too large: ${Buffer.byteLength(generated, "utf8")} bytes`);
  }
  return generated;
}

export function buildIndexEntry({ file, meta }) {
  return {
    url: file,
    name: meta.name,
    description: meta.description,
    provides: ["music"],
  };
}
