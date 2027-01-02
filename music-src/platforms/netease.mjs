// Self-hosted NetEase Cloud Music adapter (official search/URL APIs first, optional fallback).
import { mtvArray, mtvConfig, mtvInt, mtvNormalizeQuality, mtvNumber, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvNeteaseWeapiBody } from "../shared/crypto.mjs";
import { mtvPostJsonSafe } from "../shared/net.mjs";
import { mtvThirdpartyNetease } from "../shared/thirdparty.mjs";

const MTV_NETEASE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const MTV_NETEASE_BASE = "https://music.163.com";
const MTV_NETEASE_SEARCH = "/weapi/search/get?csrf_token=";
const MTV_NETEASE_URL = "/weapi/song/enhance/player/url/v1?csrf_token=";
const MTV_NETEASE_LYRIC = "/weapi/song/lyric?csrf_token=";

function mtvNeteaseHeaders(cookie) {
  const headers = {
    Referer: `${MTV_NETEASE_BASE}/`,
    Origin: MTV_NETEASE_BASE,
    "Content-Type": "application/x-www-form-urlencoded",
    "User-Agent": MTV_NETEASE_UA,
  };
  if (mtvText(cookie)) headers.Cookie = mtvText(cookie);
  return headers;
}

function mtvNeteaseSong(item) {
  if (!item || typeof item !== "object") return null;
  const id = mtvText(item.id);
  const title = mtvText(item.name);
  if (!id || !title) return null;
  const artists = mtvArray(item.artists).length ? mtvArray(item.artists) : mtvArray(item.ar);
  const artist = artists
    .map((entry) => mtvText(entry && entry.name))
    .filter(Boolean)
    .join("/");
  const albumObj = mtvObject(item.album) || mtvObject(item.al);
  const album = albumObj ? mtvText(albumObj.name) : "";
  const artwork = albumObj ? mtvText(albumObj.picUrl) : "";
  let milliseconds = mtvNumber(item.duration, 0);
  if (!milliseconds) milliseconds = mtvNumber(item.dt, 0);
  const duration = milliseconds > 0 ? Math.round(milliseconds / 1000) : undefined;
  const result = { id, title };
  if (artist) result.artist = artist;
  if (album) result.album = album;
  if (artwork) result.artwork = artwork;
  if (duration) result.duration = duration;
  result.extra = { platform: "netease" };
  return result;
}

export async function neteaseSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const limit = 20;
  const offset = Math.max(0, (Math.max(1, mtvInt(page, 1)) - 1) * limit);
  const payload = JSON.stringify({ s: query, type: "1", limit: String(limit), offset: String(offset) });
  const root = await mtvPostJsonSafe(
    `${MTV_NETEASE_BASE}${MTV_NETEASE_SEARCH}`,
    mtvNeteaseWeapiBody(payload),
    mtvNeteaseHeaders(mtvConfig().neteaseCookie),
  );
  if (!root || mtvInt(root.code, -1) !== 200) return { items: [], hasMore: false };
  const result = mtvObject(root.result);
  const songs = result ? mtvArray(result.songs) : [];
  const items = songs.map(mtvNeteaseSong).filter(Boolean);
  return { items, hasMore: songs.length >= limit };
}

async function mtvNeteaseOfficialUrl(songId, level, cookie) {
  const encodeType = /lossless|hires|jymaster/i.test(level) ? "flac" : "mp3";
  const payload = JSON.stringify({ ids: `[${songId}]`, level, encodeType });
  const root = await mtvPostJsonSafe(
    `${MTV_NETEASE_BASE}${MTV_NETEASE_URL}`,
    mtvNeteaseWeapiBody(payload),
    mtvNeteaseHeaders(cookie),
  );
  if (!root) return null;
  const data = mtvArray(root.data);
  for (const entry of data) {
    if (!entry || mtvText(entry.id) !== String(songId)) continue;
    const url = mtvText(entry.url);
    if (!/^https?:\/\//i.test(url)) continue;
    const size = mtvNumber(entry.size, 0);
    if (size > 0 && size < 131072) continue;
    const bitrate = mtvNumber(entry.br, 0);
    if (bitrate > 0 && bitrate <= 1) continue;
    return {
      url,
      headers: { Referer: `${MTV_NETEASE_BASE}/`, "User-Agent": MTV_NETEASE_UA },
      ext: /\.flac(?:\?|$)/i.test(url) ? "flac" : /\.mp3(?:\?|$)/i.test(url) ? "mp3" : undefined,
      bitrate,
      level,
    };
  }
  return null;
}

export async function neteaseMedia(item, quality) {
  const songId = mtvText(item && item.id);
  if (!songId) throw new Error("netease: missing song id");
  const requested = mtvNormalizeQuality(quality);
  const cookie = mtvConfig().neteaseCookie;
  const levels =
    requested === "low"
      ? ["standard", "higher", "exhigh"]
      : requested === "standard"
        ? ["higher", "exhigh", "standard"]
        : ["exhigh", "higher", "standard"];
  let losslessFallback = null;

  if (requested === "super") {
    // Official anonymous lossless requests are commonly downgraded to 320k mp3; keep trying the
    // high tiers first, then prefer a verified third-party FLAC link, and finally the best official URL.
    for (const level of ["lossless", "hires", "jymaster"]) {
      const official = await mtvNeteaseOfficialUrl(songId, level, cookie);
      if (!official) continue;
      if (official.bitrate >= 900000 || official.ext === "flac") {
        return { url: official.url, headers: official.headers };
      }
      if (!losslessFallback) losslessFallback = official;
    }
    const thirdparty = await mtvThirdpartyNetease(songId);
    if (thirdparty) return { url: thirdparty.url, headers: thirdparty.headers };
  }

  for (const level of levels) {
    const official = await mtvNeteaseOfficialUrl(songId, level, cookie);
    if (official) return { url: official.url, headers: official.headers };
  }
  if (losslessFallback) return { url: losslessFallback.url, headers: losslessFallback.headers };

  const thirdparty = await mtvThirdpartyNetease(songId);
  if (thirdparty) return { url: thirdparty.url, headers: thirdparty.headers };
  throw new Error(`netease: no playable URL for ${songId}`);
}

export async function neteaseLyric(item) {
  const songId = mtvText(item && item.id);
  if (!songId) return null;
  const payload = JSON.stringify({ id: songId, lv: "-1", kv: "-1", tv: "-1", csrf_token: "" });
  const root = await mtvPostJsonSafe(
    `${MTV_NETEASE_BASE}${MTV_NETEASE_LYRIC}`,
    mtvNeteaseWeapiBody(payload),
    mtvNeteaseHeaders(mtvConfig().neteaseCookie),
  );
  if (!root || mtvInt(root.code, -1) !== 200) return null;
  const lrcObj = mtvObject(root.lrc);
  const transObj = mtvObject(root.tlyric);
  const rawLrc = lrcObj ? mtvText(lrcObj.lyric) : "";
  const translation = transObj ? mtvText(transObj.lyric) : "";
  if (!rawLrc) return null;
  const lyric = { rawLrc };
  if (translation) lyric.translation = translation;
  return lyric;
}

export const neteaseAdapter = {
  id: "netease",
  name: "网易云音乐",
  search: neteaseSearch,
  media: neteaseMedia,
  lyric: neteaseLyric,
};
