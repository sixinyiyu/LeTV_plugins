// Self-hosted Kuwo Music adapter.
import { mtvArray, mtvConfig, mtvInt, mtvNormalizeQuality, mtvNumber, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvExtFromUrl, mtvProbeLink } from "../shared/audio.mjs";
import { mtvGetJsonSafe } from "../shared/net.mjs";
import { mtvThirdpartyKuwo } from "../shared/thirdparty.mjs";

const MTV_KUWO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36";
const MTV_KUWO_SIGNED = "http://nmobi.kuwo.cn/mobi.s?f=web&type=convert_url_with_sign";
const MTV_KUWO_SOURCES = [
  "kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk",
  "kwplayercar_ar_6.0.0.9_B_jiakong_vh.apk",
  "kwplayercar_ar_6.0.1.0_apk_keluze.apk",
  "kwplayer_ar_4.4.2.7_B_nuoweida_vh.apk",
];

function mtvKuwoHeaders(cookie) {
  const headers = { "User-Agent": MTV_KUWO_UA, Referer: "http://www.kuwo.cn/" };
  if (mtvText(cookie)) headers.Cookie = mtvText(cookie);
  return headers;
}

function mtvKuwoCover(short) {
  let value = mtvText(short);
  if (!value) return "";
  if (value.startsWith("120/")) value = `500/${value.slice(4)}`;
  if (/^https?:\/\//i.test(value)) return value;
  return `https://img2.kuwo.cn/star/albumcover/${value}`;
}

function mtvKuwoSong(item) {
  if (!item || typeof item !== "object") return null;
  let id = mtvText(item.MUSICRID).replace(/^MUSIC_/i, "");
  if (!id) id = mtvText(item.DC_TARGETID);
  const title = mtvText(item.SONGNAME);
  if (!id || !title) return null;
  const result = { id, title };
  const artist = mtvText(item.ARTIST);
  const album = mtvText(item.ALBUM);
  const duration = mtvNumber(item.DURATION, 0);
  const artwork = mtvKuwoCover(item.web_albumpic_short);
  if (artist) result.artist = artist;
  if (album) result.album = album;
  if (duration > 0) result.duration = Math.round(duration);
  if (artwork) result.artwork = artwork;
  result.extra = { platform: "kuwo" };
  return result;
}

export async function kuwoSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const limit = 20;
  const offset = Math.max(0, (Math.max(1, mtvInt(page, 1)) - 1) * limit);
  const params = mtvQuery({
    vipver: "1",
    client: "kt",
    ft: "music",
    cluster: "0",
    strategy: "2012",
    encoding: "utf8",
    rformat: "json",
    mobi: "1",
    issubtitle: "1",
    show_copyright_off: "1",
    pn: String(offset),
    rn: String(limit),
    all: query,
  });
  const headers = mtvKuwoHeaders(mtvConfig().kuwoCookie);
  let root = null;
  for (const base of ["http://www.kuwo.cn/search/searchMusicBykeyWord", "https://www.kuwo.cn/search/searchMusicBykeyWord"]) {
    root = await mtvGetJsonSafe(`${base}${params}`, headers);
    if (root && mtvArray(root.abslist).length > 0) break;
  }
  const list = root ? mtvArray(root.abslist) : [];
  const items = list.map(mtvKuwoSong).filter(Boolean);
  return { items, hasMore: list.length >= limit };
}

function mtvKuwoFormatForQuality(quality) {
  if (quality === "super") return ["2000kflac", "320kmp3", "128kmp3"];
  if (quality === "high") return ["320kmp3", "128kmp3"];
  if (quality === "low") return ["128kmp3"];
  return ["128kmp3"];
}

async function mtvKuwoSignedUrl(songId, format, cookie) {
  const wantFlac = format === "2000kflac";
  for (const source of MTV_KUWO_SOURCES) {
    const url = `${MTV_KUWO_SIGNED}&br=${encodeURIComponent(format)}&rid=${encodeURIComponent(songId)}&source=${encodeURIComponent(source)}&user=0`;
    const root = await mtvGetJsonSafe(url, { ...mtvKuwoHeaders(cookie), Accept: "*/*" });
    if (!root || mtvInt(root.code, -1) !== 200) continue;
    const data = mtvObject(root.data);
    if (!data) continue;
    const link = mtvText(data.url);
    if (!/^https?:\/\//i.test(link)) continue;
    const returnedFormat = mtvText(data.format).toLowerCase();
    if (!["mp3", "flac", "m4a", "ogg", "wav", "ape"].includes(returnedFormat)) continue;
    if (wantFlac && returnedFormat !== "flac") continue;
    if (!mtvExtFromUrl(link)) continue;
    if (mtvNumber(data.bitrate, 0) <= 1) continue;
    const headers = { "User-Agent": MTV_KUWO_UA };
    const probe = await mtvProbeLink(link, headers, { wantFlac });
    if (!probe.ok) continue;
    return { url: link, headers, ext: probe.ext || returnedFormat };
  }
  return null;
}

export async function kuwoMedia(item, quality) {
  const songId = mtvText(item && item.id);
  if (!songId) throw new Error("kuwo: missing song id");
  const requested = mtvNormalizeQuality(quality);
  const cookie = mtvConfig().kuwoCookie;
  for (const format of mtvKuwoFormatForQuality(requested)) {
    const resolved = await mtvKuwoSignedUrl(songId, format, cookie);
    if (resolved) return { url: resolved.url, headers: resolved.headers };
  }
  const thirdparty = await mtvThirdpartyKuwo(songId);
  if (thirdparty) return { url: thirdparty.url, headers: thirdparty.headers };
  throw new Error(`kuwo: no playable URL for ${songId}`);
}

function mtvKuwoLrcTime(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return "[00:00.00]";
  const minutes = Math.floor(value / 60);
  const secs = value - minutes * 60;
  return `[${String(minutes).padStart(2, "0")}:${secs.toFixed(2).padStart(5, "0")}]`;
}

export async function kuwoLyric(item) {
  const songId = mtvText(item && item.id);
  if (!songId) return null;
  const root = await mtvGetJsonSafe(
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(songId)}`,
    { "User-Agent": MTV_KUWO_UA, Referer: "https://m.kuwo.cn/" },
  );
  const data = root && mtvObject(root.data);
  if (!data) return null;
  const lines = mtvArray(data.lrclist);
  const rendered = lines
    .map((entry) => {
      const text = mtvText(entry && entry.lineLyric);
      if (!text) return "";
      return `${mtvKuwoLrcTime(entry.time)}${text}`;
    })
    .filter(Boolean)
    .join("\n");
  if (!rendered) return null;
  return { rawLrc: rendered };
}

export const kuwoAdapter = {
  id: "kuwo",
  name: "酷我音乐",
  search: kuwoSearch,
  media: kuwoMedia,
  lyric: kuwoLyric,
};
