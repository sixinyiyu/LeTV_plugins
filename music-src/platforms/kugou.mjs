// Self-hosted Kugou Music adapter.
import {
  mtvArray,
  mtvBase64Bytes,
  mtvBytesUtf8,
  mtvConfig,
  mtvInt,
  mtvNormalizeQuality,
  mtvNumber,
  mtvObject,
  mtvQuery,
  mtvText,
} from "../shared/base.mjs";
import { mtvMd5 } from "../shared/crypto.mjs";
import { mtvExtFromUrl, mtvProbeLink } from "../shared/audio.mjs";
import { mtvGetJsonSafe } from "../shared/net.mjs";
import { mtvThirdpartyKugou } from "../shared/thirdparty.mjs";

const MTV_KUGOU_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const MTV_KUGOU_SEARCH = "https://mobiles.kugou.com/api/v3/search/song?";
const MTV_KUGOU_CDN = "https://trackercdn.kugou.com/i/v2/";
const MTV_KUGOU_KRCS = "https://krcs.kugou.com/search?";
const MTV_KUGOU_LYRICS = "https://lyrics.kugou.com/download?";

function mtvKugouHeaders(cookie) {
  const headers = { "User-Agent": MTV_KUGOU_UA };
  if (mtvText(cookie)) headers.Cookie = mtvText(cookie);
  return headers;
}

function mtvKugouSong(item) {
  if (!item || typeof item !== "object") return null;
  const hash128 = mtvText(item.hash);
  const hash320 = mtvText(item["320hash"]);
  const hashSq = mtvText(item.sqhash);
  const id = hash128 || hash320 || hashSq;
  const title = mtvText(item.songname);
  if (!id || !title) return null;
  const result = { id, title };
  const artist = mtvText(item.singername);
  const album = mtvText(item.album_name);
  const duration = mtvNumber(item.duration, 0);
  if (artist) result.artist = artist;
  if (album) result.album = album;
  if (duration > 0) result.duration = Math.round(duration);
  const artwork = mtvText(item.Image) || mtvText(item.AlbumImage);
  if (artwork) result.artwork = artwork.replace("{size}", "480");
  result.extra = {
    platform: "kugou",
    hash128,
    hash320,
    hashSq,
  };
  return result;
}

export async function kugouSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const limit = 20;
  const params = mtvQuery({
    format: "json",
    keyword: query,
    page: String(Math.max(1, mtvInt(page, 1))),
    pagesize: String(limit),
    showtype: "1",
  });
  const root = await mtvGetJsonSafe(
    `${MTV_KUGOU_SEARCH}${params}`,
    mtvKugouHeaders(mtvConfig().kugouCookie),
  );
  const data = root && mtvObject(root.data);
  const list = data ? mtvArray(data.info) : [];
  const items = list.map(mtvKugouSong).filter(Boolean);
  return { items, hasMore: list.length >= limit };
}

function mtvKugouCandidateHashes(item, quality) {
  const extra = (item && item.extra) || {};
  const hash128 = mtvText(extra.hash128) || mtvText(item && item.id);
  const hash320 = mtvText(extra.hash320);
  const hashSq = mtvText(extra.hashSq);
  const unique = (values) => {
    const seen = new Set();
    const out = [];
    for (const value of values) {
      if (!value || seen.has(value)) continue;
      seen.add(value);
      out.push(value);
    }
    return out;
  };
  if (quality === "super") return unique([hashSq, hash320, hash128]);
  if (quality === "high") return unique([hash320, hash128]);
  return unique([hash128, hash320]);
}

async function mtvKugouCdnUrl(hash, cookie) {
  const key = mtvMd5(`${hash}kgcloudv2`);
  const url =
    `${MTV_KUGOU_CDN}?cdnBackup=1&behavior=download&pid=1&cmd=21&appid=1001&hash=${encodeURIComponent(hash)}&key=${encodeURIComponent(key)}`;
  const root = await mtvGetJsonSafe(url, mtvKugouHeaders(cookie));
  if (!root || mtvInt(root.status, -1) !== 1) return "";
  const candidates = [
    ...mtvArray(root.mp3Url),
    ...mtvArray(root.url),
    ...mtvArray(root.backup_url),
  ];
  for (const candidate of candidates) {
    const link = mtvText(candidate);
    if (/^https?:\/\//i.test(link)) return link;
  }
  return "";
}

export async function kugouMedia(item, quality) {
  const requested = mtvNormalizeQuality(quality);
  const cookie = mtvConfig().kugouCookie;
  const headers = { "User-Agent": MTV_KUGOU_UA };
  const hashes = mtvKugouCandidateHashes(item, requested);
  for (const hash of hashes) {
    const link = await mtvKugouCdnUrl(hash, cookie);
    if (!link) continue;
    const wantFlac = requested === "super" && hash === mtvText(item && item.extra && item.extra.hashSq);
    const probe = await mtvProbeLink(link, headers, { wantFlac });
    if (probe.ok) return { url: link, headers };
  }
  const fallbackHash = mtvText(item && item.id) || hashes[0];
  const thirdparty = await mtvThirdpartyKugou(fallbackHash);
  if (thirdparty) return { url: thirdparty.url, headers: thirdparty.headers };
  if (!hashes.length) throw new Error("kugou: missing hash");
  throw new Error(`kugou: no playable URL for ${fallbackHash}`);
}

export async function kugouLyric(item) {
  const hash = mtvText(item && item.id);
  if (!hash) return null;
  const name = mtvText(item && item.title);
  const artist = mtvText(item && item.artist);
  const duration = mtvInt(item && item.duration, 0);
  const query = mtvQuery({
    ver: "1",
    man: "yes",
    client: "mobi",
    keyword: `${name} - ${artist}`,
    duration: String(duration),
    hash,
  });
  const search = await mtvGetJsonSafe(`${MTV_KUGOU_KRCS}${query}`, { "User-Agent": MTV_KUGOU_UA });
  const candidates = search ? mtvArray(search.candidates) : [];
  const candidate = candidates[0] && mtvObject(candidates[0]);
  if (!candidate) return null;
  const id = mtvText(candidate.id);
  const accessKey = mtvText(candidate.accesskey);
  if (!id || !accessKey) return null;
  const download = await mtvGetJsonSafe(
    `${MTV_KUGOU_LYRICS}ver=1&client=pc&id=${encodeURIComponent(id)}&accesskey=${encodeURIComponent(accessKey)}&fmt=lrc&charset=utf8`,
    { "User-Agent": MTV_KUGOU_UA },
  );
  if (!download || mtvInt(download.status, -1) !== 200) return null;
  const content = mtvText(download.content);
  if (!content) return null;
  const rawLrc = mtvBytesUtf8(mtvBase64Bytes(content)).replace(/^\uFEFF/, "");
  if (rawLrc.length <= 16) return null;
  return { rawLrc };
}

export const kugouAdapter = {
  id: "kugou",
  name: "酷狗音乐",
  search: kugouSearch,
  media: kugouMedia,
  lyric: kugouLyric,
};
