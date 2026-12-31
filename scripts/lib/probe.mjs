import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

function ipv4IsPrivate(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return true;
  const [a, b] = parts;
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

function isPrivateIp(address) {
  let value = String(address).trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);
  if (net.isIPv4(value)) return ipv4IsPrivate(value);
  if (net.isIPv6(value)) {
    if (value === "::" || value === "::1") return true;
    if (value.startsWith("::ffff:")) return ipv4IsPrivate(value.slice(7));
    return (
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      value.startsWith("fe8") ||
      value.startsWith("fe9") ||
      value.startsWith("fea") ||
      value.startsWith("feb") ||
      value.startsWith("ff")
    );
  }
  return false;
}

const lookupCache = new Map();

async function hostIsForbidden(hostname) {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (net.isIP(host)) return isPrivateIp(host);
  if (!lookupCache.has(host)) {
    const lookup = dns
      .lookup(host, { all: true, verbatim: true })
      .then((records) => records.map((record) => record.address));
    lookup.catch(() => lookupCache.delete(host));
    lookupCache.set(host, lookup);
  }
  const addresses = await lookupCache.get(host);
  return addresses.length === 0 || addresses.some((address) => isPrivateIp(address));
}

function fail(reason) {
  return { status: "failed", reason };
}

function validateBody(buffer, contentType, isHls) {
  const lowerType = String(contentType || "").toLowerCase();
  if (lowerType.includes("text/html")) return fail("html_response");
  if (buffer.length === 0) return fail("empty_body");

  if (isHls) {
    const text = buffer.toString("utf8");
    if (!/#EXTM3U/i.test(text)) return fail("not_m3u8");
    if (!/#EXTINF|#EXT-X-/i.test(text)) return fail("empty_m3u8");
    return { status: "ok" };
  }

  const prefix = buffer.subarray(0, Math.min(buffer.length, 512)).toString("utf8").trimStart().toLowerCase();
  if (prefix.startsWith("<") || prefix.includes("<html") || prefix.includes("<!doctype")) {
    return fail("html_response");
  }
  if (prefix.startsWith("#extm3u") || prefix.includes("#extinf")) return { status: "ok" };
  const mediaType = /^(video|audio)\//.test(lowerType) || /mpegurl|octet-stream|mp2t|flv|dash\+xml/.test(lowerType);
  const binaryHeader =
    buffer[0] === 0x47 ||
    buffer.subarray(0, 3).toString("ascii") === "FLV" ||
    buffer.subarray(4, 8).toString("ascii") === "ftyp";
  if (!mediaType && !binaryHeader) return fail("not_media");
  return { status: "ok" };
}

async function requestOnce(urlString, headers, opts, redirects = 0) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return fail("invalid_url");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { status: "skipped", reason: "unsupported_scheme" };
  }
  try {
    if (await hostIsForbidden(parsed.hostname)) return { status: "skipped", reason: "private_host" };
  } catch (error) {
    return fail(error.code || "dns_error");
  }

  return await new Promise((resolve) => {

    const client = parsed.protocol === "https:" ? https : http;
    const requestHeaders = {};
    for (const [key, value] of Object.entries({
      "user-agent": "LeTV_plugins-sync/1.0",
      accept: "*/*",
      connection: "close",
      ...headers,
    })) {
      requestHeaders[key.toLowerCase()] = value;
    }
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = client.request(
      parsed,
      {
        method: "GET",
        headers: requestHeaders,
        timeout: opts.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.on("error", (error) => finish(fail(error.code || "response_error")));
          res.on("end", () => {
            if (redirects >= (opts.maxRedirects ?? 5)) {
              finish(fail("too_many_redirects"));
              return;
            }
            let next;
            try {
              next = new URL(res.headers.location, parsed).toString();
            } catch {
              finish(fail("bad_redirect"));
              return;
            }
            requestOnce(next, headers, opts, redirects + 1).then(finish);
          });
          res.resume();
          return;
        }

        if (status < 200 || status >= 400) {
          res.on("error", (error) => finish(fail(error.code || "response_error")));
          res.on("end", () => finish(fail(`http_${status}`)));
          res.resume();
          return;
        }

        const contentType = String(res.headers["content-type"] || "");
        const isHls = /\.m3u8(?:$|[?#])/i.test(parsed.toString()) || /mpegurl/i.test(contentType);
        const limit = isHls ? Math.max(opts.maxBytes ?? 65536, 256 * 1024) : 1024;
        const chunks = [];
        let total = 0;

        const complete = () => {
          if (settled) return;
          const buffer = Buffer.concat(chunks);
          const result = validateBody(buffer, contentType, isHls);
          finish(result);
          res.destroy();
        };

        res.on("data", (chunk) => {
          if (settled) return;
          chunks.push(chunk);
          total += chunk.length;
          if (total >= limit) complete();
        });
        res.on("end", complete);
        res.on("error", (error) => finish(fail(error.code || "response_error")));
        res.on("aborted", () => finish(fail("aborted")));
      },
    );

    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (error) => finish(fail(error.code || error.message || "request_error")));
    req.end();
  });
}

export async function probeUrl(rawUrl, headers, opts) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    return { status: "failed", reason: "invalid_url" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { status: "skipped", reason: "unsupported_scheme" };
  }

  const attempts = 1 + Math.max(0, Number(opts.retries ?? 0));
  let last = fail("request_error");
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const startedAt = performance.now();
    last = await requestOnce(parsed.toString(), headers || {}, opts);
    if (last.status === "ok") return { ...last, latencyMs: Math.max(0, Math.round(performance.now() - startedAt)) };
    if (last.status === "skipped") return last;
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return last;
}

export async function mapLimit(items, limit, worker) {
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, run));
  return results;
}
