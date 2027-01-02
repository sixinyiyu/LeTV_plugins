// Minimal request helpers around the plugin host's global `http`.
import { mtvJson } from "./base.mjs";

export async function mtvRequest(options) {
  const host = globalThis.http;
  if (!host || typeof host.request !== "function") throw new Error("plugin host http.request is unavailable");
  const request = {
    url: String(options.url || ""),
    method: String(options.method || "GET").toUpperCase(),
    headers: options.headers && typeof options.headers === "object" ? options.headers : {},
  };
  if (options.body !== undefined && options.body !== null) request.body = String(options.body);
  if (options.redirect) request.redirect = options.redirect;
  if (options.responseType) request.responseType = options.responseType;
  const rawTimeout = Number(options.timeoutMs);
  const limit = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 9000;
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(host.request(request)),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`request timeout after ${limit}ms`);
          error.code = "TIMEOUT";
          reject(error);
        }, limit);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function mtvGetResponse(url, headers = {}, options = {}) {
  return await mtvRequest({ ...options, url, method: "GET", headers });
}

export async function mtvPostResponse(url, body, headers = {}, options = {}) {
  return await mtvRequest({ ...options, url, method: "POST", headers, body });
}

export function mtvResponseText(response) {
  if (!response) return "";
  if (typeof response.body === "string") return response.body;
  return response.body === undefined || response.body === null ? "" : String(response.body);
}

export function mtvResponseOk(response) {
  return Boolean(response && response.status >= 200 && response.status < 300);
}

export async function mtvGetText(url, headers = {}, options = {}) {
  const response = await mtvGetResponse(url, headers, options);
  if (!mtvResponseOk(response)) {
    const error = new Error(`HTTP ${response ? response.status : 0} from ${String(url).split("?")[0]}`);
    error.status = response ? response.status : 0;
    throw error;
  }
  return await mtvResponseText(response);
}

export async function mtvGetJsonSafe(url, headers = {}, options = {}) {
  try {
    const response = await mtvGetResponse(url, headers, options);
    if (!mtvResponseOk(response)) return null;
    return mtvJson(await mtvResponseText(response));
  } catch (_) {
    return null;
  }
}

export async function mtvPostJsonSafe(url, body, headers = {}, options = {}) {
  try {
    const response = await mtvPostResponse(url, body, headers, options);
    if (!mtvResponseOk(response)) return null;
    return mtvJson(await mtvResponseText(response));
  } catch (_) {
    return null;
  }
}
