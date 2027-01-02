// Self-hosted Migu Music adapter.
import { mtvArray, mtvInt, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvGetJsonSafe, mtvGetText } from "../shared/net.mjs";

const MTV_MIGU_UA =
  "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const MTV_MIGU_SEARCH = "https://pd.musicapp.migu.cn/MIGUM2.0/v1.0/content/search_all.do";
const MTV_MIGU_URL = "https://c.musicapp.migu.cn/MIGUM2.0/v2.0/content/listen-url";
const MTV_MIGU_SONG = "https://c.musicapp.migu.cn/MIGUM3.0/resource/song/by-contentids/v2.0";
const MTV_MIGU_SEARCH_SWITCH =
  '{"song":1,"album":0,"singer":0,"tagSong":0,"mvSong":0,"songlist":0,"bestShow":0}';

function mtvMiguParseDuration(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value > 36000 ? Math.round(value / 1000) : Math.round(value);
  }
  const text = mtvText(value);
  if (!text) return 0;
  const colon = text.match(/^(\d+):(\d+)$/);
  if (colon) return Number.parseInt(colon[1], 10) * 60 + Number.parseInt(colon[2], 10);
  const numeric = Number.parseInt(text, 10);
  if (Number.isFinite(numeric) && numeric > 0) return numeric > 36000 ? Math.round(numeric / 1000) : numeric;
  return 0;
}

function mtvMiguSong(item) {
  if (!item || typeof item !== "object") return null;
  const contentId = mtvText(item.contentId);
  const copyrightId = mtvText(item.copyrightId);
  const title = mtvText(item.name);
  if (!contentId || !copyrightId || !title) return null;
  const artist = mtvArray(item.singers)
    .map((entry) => mtvText(entry && entry.name))
    .filter(Boolean)
    .join("/");
  const albums = mtvArray(item.albums);
  const album = albums.length ? mtvText(albums[0] && albums[0].name) : "";
  let artwork = "";
  const images = mtvArray(item.imgItems);
  for (const image of images) {
    const data = mtvObject(image);
    if (data && mtvText(data.imgSizeType) === "03" && mtvText(data.img)) {
      artwork = mtvText(data.img);
      break;
    }
  }
  if (!artwork && images.length) {
    const first = mtvObject(images[0]);
    if (first) artwork = mtvText(first.img);
  }
  const duration = mtvMiguParseDuration(
    item.duration ?? item.length ?? item.playTime ?? item.timeLength ?? "",
  );
  const result = { id: `${contentId}#${copyrightId}`, title };
  if (artist) result.artist = artist;
  if (album) result.album = album;
  if (artwork) result.artwork = artwork;
  if (duration > 0) result.duration = duration;
  result.extra = { platform: "migu", contentId, copyrightId };
  return result;
}

export async function miguSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const limit = 20;
  const params = mtvQuery({
    ua: "Android_migu",
    version: "5.0.1",
    text: query,
    pageNo: String(Math.max(1, mtvInt(page, 1))),
    pageSize: String(limit),
    searchSwitch: MTV_MIGU_SEARCH_SWITCH,
  });
  const root = await mtvGetJsonSafe(`${MTV_MIGU_SEARCH}${params}`, {
    Referer: "https://music.migu.cn/",
    "User-Agent": MTV_MIGU_UA,
  });
  const resultData = root && mtvObject(root.songResultData);
  const list = resultData ? mtvArray(resultData.result) : [];
  const items = list.map(mtvMiguSong).filter(Boolean);
  return { items, hasMore: list.length >= limit };
}

function mtvMiguParseId(item) {
  const extra = (item && item.extra) || {};
  let contentId = mtvText(extra.contentId);
  let copyrightId = mtvText(extra.copyrightId);
  const raw = mtvText(item && item.id);
  if (!contentId || !copyrightId) {
    const hash = raw.indexOf("#");
    if (hash >= 0) {
      if (!contentId) contentId = raw.slice(0, hash);
      if (!copyrightId) copyrightId = raw.slice(hash + 1);
    } else if (!contentId) {
      contentId = raw;
    }
  }
  return { contentId, copyrightId };
}

export async function miguMedia(item) {
  const { contentId, copyrightId } = mtvMiguParseId(item);
  if (!contentId || !copyrightId) throw new Error("migu: missing contentId/copyrightId");
  const params = mtvQuery({
    netType: "00",
    resourceType: "2",
    toneFlag: "PQ",
    copyrightId,
    contentId,
  });
  const root = await mtvGetJsonSafe(`${MTV_MIGU_URL}${params}`, {
    Referer: "https://m.music.migu.cn/",
    channel: "0140210",
    "User-Agent": MTV_MIGU_UA,
  });
  const data = root && mtvObject(root.data);
  const url = data ? mtvText(data.url) : "";
  if (!/^https?:\/\//i.test(url)) throw new Error(`migu: no playable URL for ${contentId}`);
  return {
    url,
    headers: {
      Referer: "https://m.music.migu.cn/",
      channel: "0140210",
      "User-Agent": MTV_MIGU_UA,
    },
  };
}

export async function miguLyric(item) {
  const { contentId } = mtvMiguParseId(item);
  if (!contentId) return null;
  const root = await mtvGetJsonSafe(
    `${MTV_MIGU_SONG}?contentId=${encodeURIComponent(contentId)}`,
    { Referer: "https://music.migu.cn/", "User-Agent": MTV_MIGU_UA },
  );
  const data = root ? mtvArray(root.data) : [];
  if (!data.length) return null;
  const first = mtvObject(data[0]);
  const lyricUrl = first ? mtvText(first.lrcUrl) : "";
  if (!/^https?:\/\//i.test(lyricUrl)) return null;
  try {
    const raw = await mtvGetText(lyricUrl, { "User-Agent": MTV_MIGU_UA });
    const rawLrc = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    if (rawLrc.length <= 16) return null;
    return { rawLrc };
  } catch (_) {
    return null;
  }
}

export const miguAdapter = {
  id: "migu",
  name: "咪咕音乐",
  search: miguSearch,
  media: miguMedia,
  lyric: miguLyric,
};
