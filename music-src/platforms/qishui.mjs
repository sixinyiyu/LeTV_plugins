// Self-hosted Qishui Music adapter (Douyin luna car API + open relay for media URLs).
import { mtvArray, mtvInt, mtvObject, mtvText } from "../shared/base.mjs";
import { mtvExtFromUrl, mtvProbeLink } from "../shared/audio.mjs";
import { mtvGetJsonSafe, mtvPostJsonSafe } from "../shared/net.mjs";

const MTV_QISHUI_CAR_UA = "com.luna.music.car/1.1.28";
const MTV_QISHUI_CAR_TOKEN = "clt.luna.is.number.one";
const MTV_QISHUI_SEARCH_BASE = "https://open.douyin.com/api/luna/v1/platform/search/?";
const MTV_QISHUI_MGET_BASE = "https://open.douyin.com/api/luna/v1/platform/media/mget/?";
const MTV_QISHUI_DEVICE =
  "aid=765213&app_id=765213&app_name=luna_music_car&version_code=101027&version_name=1.1.27&channel=BYD&sdk_aid=753999&caller_name=luna_open_sdk&device_id=D6FFLGFXOSYIPTWPCPQ572RYSWCGYTOHC6MSH7ZZK442ORVODB2Q01&device_platform=android&device_type=M2103K19C&os_version=13&iid=1738743626087440";
const MTV_QISHUI_RELAY = "http://molan.guoyue2010.cn/qishui2.php";
const MTV_QISHUI_REFERER = "https://www.douyin.com/";

function mtvQishuiHeaders(extra = {}) {
  return {
    "Content-Type": "application/json",
    "access-token": MTV_QISHUI_CAR_TOKEN,
    "User-Agent": MTV_QISHUI_CAR_UA,
    Referer: MTV_QISHUI_REFERER,
    ...extra,
  };
}

function mtvQishuiSong(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (mtvText(entry.item_type) && mtvText(entry.item_type) !== "track") return null;
  const track = mtvObject(entry.track);
  if (!track) return null;
  const base = mtvObject(track.base_info);
  const id = mtvText(entry.id) || (base ? mtvText(base.id) : "");
  const title = base ? mtvText(base.name) : "";
  if (!id || !title) return null;
  let artist = "";
  const related = mtvObject(track.related_info);
  if (related) {
    const links = mtvArray(related.artist_links);
    if (links.length) {
      const first = mtvObject(links[0]);
      if (first) artist = mtvText(first.name);
    }
    if (!artist) {
      const album = mtvObject(related.album_link);
      if (album) artist = mtvText(album.artist_name);
    }
  }
  if (!artist && base) {
    const team = mtvObject(base.song_maker_team);
    const composers = team ? mtvArray(team.composers) : [];
    if (composers.length) {
      const first = mtvObject(composers[0]);
      if (first) artist = mtvText(first.name);
    }
  }
  let album = "";
  if (related) {
    const albumLink = mtvObject(related.album_link);
    const name = albumLink ? mtvText(albumLink.name) : "";
    if (name && name !== title) album = name;
  }
  let artwork = "";
  const display = mtvObject(track.display_info);
  if (display) {
    const cover = mtvObject(display.cover_url);
    if (cover) {
      const uri = mtvText(cover.uri);
      const urls = mtvArray(cover.urls);
      const prefix = urls.length ? mtvText(urls[0]) : "";
      if (uri && prefix) artwork = `${prefix}${uri}`;
    }
  }
  const durationMs = base ? mtvInt(base.duration_ms, 0) : 0;
  const result = { id, title };
  if (artist) result.artist = artist;
  if (album) result.album = album;
  if (artwork) result.artwork = artwork;
  if (durationMs > 0) result.duration = Math.round(durationMs / 1000);
  result.extra = { platform: "qishui" };
  return result;
}

export async function qishuiSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const pageNum = Math.max(1, mtvInt(page, 1));
  const body = JSON.stringify({
    q: query,
    search_type: "track",
    cursor: String((pageNum - 1) * 20),
    search_method: "input",
    search_scene: "main",
  });
  const root = await mtvPostJsonSafe(
    `${MTV_QISHUI_SEARCH_BASE}${MTV_QISHUI_DEVICE}`,
    body,
    mtvQishuiHeaders(),
  );
  const data = root && mtvObject(root.data);
  const groups = data ? mtvArray(data.result_groups) : [];
  const items = [];
  const seen = new Set();
  for (const group of groups) {
    const groupObj = mtvObject(group);
    if (!groupObj) continue;
    for (const entry of mtvArray(groupObj.data)) {
      const entity = mtvObject(entry && entry.entity);
      const mapped = mtvQishuiSong(entity);
      if (!mapped || seen.has(mapped.id)) continue;
      seen.add(mapped.id);
      items.push(mapped);
    }
  }
  return { items: items.slice(0, 40), hasMore: items.length >= 20 };
}

async function mtvQishuiRelay(songId, code) {
  const url = `${MTV_QISHUI_RELAY}?id=${encodeURIComponent(songId)}&quality=${encodeURIComponent(code)}`;
  const root = await mtvGetJsonSafe(url, {
    "User-Agent": MTV_QISHUI_CAR_UA,
    key: "molan",
  });
  if (!root || mtvInt(root.code, -1) !== 0) return null;
  const data = mtvObject(root.data);
  if (!data) return null;
  const link = mtvText(data.url);
  if (!/^https?:\/\//i.test(link)) return null;
  const ext = mtvText(data.vtype).toLowerCase();
  const playbackHeaders = {
    Referer: MTV_QISHUI_REFERER,
    "User-Agent": MTV_QISHUI_CAR_UA,
  };
  const probe = await mtvProbeLink(link, playbackHeaders, { wantFlac: ext === "flac" });
  if (!probe.ok) return null;
  return { url: link, headers: playbackHeaders, ext: probe.ext || ext };
}

export async function qishuiMedia(item) {
  const songId = mtvText(item && item.id);
  if (!songId) throw new Error("qishui: missing track id");
  for (const code of ["Q01", "Q08"]) {
    const resolved = await mtvQishuiRelay(songId, code);
    if (resolved) return { url: resolved.url, headers: resolved.headers };
  }
  throw new Error(`qishui: no playable URL for ${songId}`);
}

function mtvQishuiTime(ms) {
  const value = Math.max(0, mtvInt(ms, 0));
  const totalSeconds = Math.floor(value / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const millis = value - totalSeconds * 1000;
  return `[${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}]`;
}

function mtvQishuiKaraokeToLrc(content) {
  const raw = String(content || "");
  if (!raw) return "";
  if (!/\[\d+,\d+\]/.test(raw)) {
    return /\[\d{2}:\d{2}/.test(raw) ? raw : "";
  }
  const lines = [];
  const linePattern = /\[(\d+),(\d+)\]([^\[]*)/g;
  let match = linePattern.exec(raw);
  while (match) {
    const startMs = Number.parseInt(match[1], 10);
    const text = match[3].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    if (text) lines.push(`${mtvQishuiTime(startMs)}${text}`);
    match = linePattern.exec(raw);
  }
  return lines.join("\n");
}

export async function qishuiLyric(item) {
  const songId = mtvText(item && item.id);
  if (!songId) return null;
  const body = JSON.stringify({
    media_list: [{ id: songId, type: "track" }],
    card_context: {},
  });
  const root = await mtvPostJsonSafe(
    `${MTV_QISHUI_MGET_BASE}${MTV_QISHUI_DEVICE}`,
    body,
    mtvQishuiHeaders(),
  );
  const data = root && mtvObject(root.data);
  const mediaList = data ? mtvArray(data.media_list) : [];
  if (!mediaList.length) return null;
  const first = mtvObject(mediaList[0]);
  const track = first ? mtvObject(first.track_entity) : null;
  const display = track ? mtvObject(track.display_info) : null;
  const lyricInfo = display ? mtvObject(display.lyric_info) : null;
  const lyricEntity = lyricInfo ? mtvObject(lyricInfo.lyric_entity) : null;
  const content = lyricEntity ? mtvText(lyricEntity.content) : "";
  const rawLrc = mtvQishuiKaraokeToLrc(content);
  return rawLrc ? { rawLrc } : null;
}

export const qishuiAdapter = {
  id: "qishui",
  name: "汽水音乐",
  search: qishuiSearch,
  media: qishuiMedia,
  lyric: qishuiLyric,
};
