// Self-hosted Udio adapter (AI music search, playlists/rankings and lyrics).
import { mtvArray, mtvInt, mtvJson, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvGetResponse, mtvPostResponse, mtvResponseText } from "../shared/net.mjs";

const MTV_UDIO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36 Edg/106.0.0.0";
const MTV_UDIO_PAGE_SIZE = 30;

function mtvUdioHeaders() {
  return {
    "user-agent": MTV_UDIO_UA,
    "content-type": "application/json",
    accept: "application/json",
    referer: "https://www.udio.com/",
  };
}

async function mtvUdioPost(path, body) {
  const response = await mtvPostResponse(
    `https://www.udio.com${path}`,
    JSON.stringify(body),
    mtvUdioHeaders(),
    { timeoutMs: 9000 },
  );
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error(`Udio HTTP ${response ? response.status : 0}`);
  }
  const parsed = mtvJson(mtvResponseText(response));
  if (!parsed || typeof parsed !== "object") throw new Error("Udio returned invalid JSON");
  return parsed;
}

async function mtvUdioGet(path) {
  const response = await mtvGetResponse(`https://www.udio.com${path}`, mtvUdioHeaders(), {
    timeoutMs: 9000,
  });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error(`Udio HTTP ${response ? response.status : 0}`);
  }
  const parsed = mtvJson(mtvResponseText(response));
  if (!parsed || typeof parsed !== "object") throw new Error("Udio returned invalid JSON");
  return parsed;
}

function mtvUdioFormatSong(song) {
  if (!song || typeof song !== "object") return null;
  const extra = {};
  if (song.song_path) extra.url = song.song_path;
  if (song.lyrics) extra.rawLrc = song.lyrics;
  if (song.video_path) extra.mv = song.video_path;
  return {
    id: String(song.id === undefined || song.id === null ? "" : song.id),
    title: song.title || "",
    artist: song.artist || "",
    artwork: song.image_path || undefined,
    duration: Number(song.duration) || 0,
    extra,
  };
}

function mtvUdioFormatSongs(songs) {
  return mtvArray(songs)
    .map(mtvUdioFormatSong)
    .filter((item) => item && item.id && item.title);
}

export async function udioSearch(keyword, page = 1) {
  const pageNumber = Math.max(1, mtvInt(page, 1));
  const body = {
    searchQuery: { sort: "plays", searchTerm: mtvText(keyword) },
    pageParam: pageNumber - 1,
    pageSize: MTV_UDIO_PAGE_SIZE,
    trendingId: "93de406e-bdc1-40a6-befd-90637a362158",
  };
  const data = await mtvUdioPost("/api/songs/search", body);
  const songs = mtvArray(data.data);
  return {
    items: mtvUdioFormatSongs(songs),
    hasMore: songs.length >= MTV_UDIO_PAGE_SIZE,
  };
}

export async function udioMedia(item) {
  const extra = mtvObject(item && item.extra) || {};
  if (!extra.url) throw new Error("Udio song has no playback URL");
  return { url: String(extra.url) };
}

export async function udioTopLists() {
  return [
    {
      title: "趋势榜",
      items: [
        { id: "today", title: "最近一天", extra: { type: "search", maxAgeInHours: 24 } },
        { id: "1week", title: "最近一周", extra: { type: "search", maxAgeInHours: 168 } },
        { id: "1month", title: "最近一月", extra: { type: "search", maxAgeInHours: 720 } },
        { id: "alltime", title: "全部时间", extra: { type: "search" } },
      ],
    },
    {
      title: "流派榜单",
      items: [
        { id: "89f0089f-1bfe-4713-8070-5830a6161afb", title: "爵士", extra: { type: "playlist" } },
        { id: "935deb12-dc32-4005-a1fe-3c00c284ca52", title: "乡村", extra: { type: "playlist" } },
        { id: "6028ad08-68cb-406d-aa35-a4917b6467d6", title: "流行", extra: { type: "playlist" } },
        { id: "d033aa6e-655e-45d0-8138-dc9a0dc6b3a6", title: "摇滚", extra: { type: "playlist" } },
      ],
    },
  ];
}

export async function udioTopListDetail(topListItem) {
  const extra = mtvObject(topListItem && topListItem.extra) || {};
  if (extra.type === "playlist") {
    const id = mtvText(topListItem && topListItem.id);
    const playlist = await mtvUdioGet(`/api/playlists${mtvQuery({ id })}`);
    const first = mtvArray(playlist.playlists)[0] || {};
    const ids = Array.isArray(first.song_list) ? first.song_list.join(",") : String(first.song_list || "");
    if (!ids) return { items: [], hasMore: false };
    const songs = await mtvUdioGet(`/api/songs${mtvQuery({ songIds: ids })}`);
    return {
      items: mtvUdioFormatSongs(songs.songs),
      hasMore: false,
    };
  }
  const searchQuery = { sort: "plays", searchTerm: "" };
  if (extra.maxAgeInHours) searchQuery.maxAgeInHours = extra.maxAgeInHours;
  const data = await mtvUdioPost("/api/songs/search", {
    searchQuery,
    pageParam: 0,
    pageSize: MTV_UDIO_PAGE_SIZE,
  });
  return {
    items: mtvUdioFormatSongs(data.data),
    hasMore: false,
  };
}

export async function udioLyric(item) {
  const raw = item && item.extra && item.extra.rawLrc;
  return raw ? { rawLrc: String(raw) } : null;
}

export const udioAdapter = {
  id: "udio",
  name: "Udio",
  search: udioSearch,
  media: udioMedia,
  topLists: udioTopLists,
  topListDetail: udioTopListDetail,
  lyric: udioLyric,
};
