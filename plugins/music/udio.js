// ==LeTVPlugin==
// {
//   "id": "music-udio",
//   "name": "Udio",
//   "version": 1,
//   "api": 2,
//   "provides": ["music"],
//   "description": "搜索并播放 Udio AI 音乐（由 MusicFree udio 插件改造）",
//   "hosts": ["www.udio.com"],
//   "translations": {
//     "en": {
//       "description": "Search and play Udio AI music (ported from the MusicFree plugin)"
//     }
//   }
// }
// ==/LeTVPlugin==

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/106.0.0.0 Safari/537.36 Edg/106.0.0.0";
const PAGE_SIZE = 30;

function headers() {
  return {
    "user-agent": UA,
    "content-type": "application/json",
    accept: "application/json",
    referer: "https://www.udio.com/",
  };
}

async function postJson(path, body) {
  const res = await http.request({
    url: `https://www.udio.com${path}`,
    method: "POST",
    headers: headers(),
    body: JSON.stringify(body),
    responseType: "text",
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Udio HTTP ${res.status}`);
  return JSON.parse(res.body);
}

async function getJson(path) {
  const text = await http.get(`https://www.udio.com${path}`, headers());
  return JSON.parse(text);
}

function formatSong(song) {
  const extra = {};
  if (song.song_path) extra.url = song.song_path;
  if (song.lyrics) extra.rawLrc = song.lyrics;
  if (song.video_path) extra.mv = song.video_path;
  return {
    id: String(song.id == null ? "" : song.id),
    title: song.title || "",
    artist: song.artist || "",
    artwork: song.image_path || undefined,
    duration: Number(song.duration) || 0,
    extra,
  };
}

async function search(keyword, page, kind) {
  const body = {
    searchQuery: { sort: "plays", searchTerm: keyword },
    pageParam: Math.max(0, page - 1),
    pageSize: PAGE_SIZE,
    trendingId: "93de406e-bdc1-40a6-befd-90637a362158",
  };
  const data = await postJson("/api/songs/search", body);
  const songs = Array.isArray(data.data) ? data.data : [];
  return {
    items: songs.map(formatSong).filter((item) => item.id && item.title),
    hasMore: songs.length >= PAGE_SIZE,
  };
}

async function getMediaSource(item) {
  const extra = item.extra || {};
  if (!extra.url) throw new Error("Udio song has no playback URL");
  return { url: extra.url };
}

async function getTopLists() {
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

async function getTopListDetail(topListItem) {
  const extra = topListItem.extra || {};
  if (extra.type === "playlist") {
    const playlist = await getJson(`/api/playlists?id=${encodeURIComponent(topListItem.id)}`);
    const first = (playlist.playlists || [])[0] || {};
    const ids = Array.isArray(first.song_list) ? first.song_list.join(",") : String(first.song_list || "");
    if (!ids) return { items: [], hasMore: false };
    const songs = await getJson(`/api/songs?songIds=${encodeURIComponent(ids)}`);
    return {
      items: (songs.songs || []).map(formatSong).filter((item) => item.id && item.title),
      hasMore: false,
    };
  }
  const searchQuery = { sort: "plays", searchTerm: "" };
  if (extra.maxAgeInHours) searchQuery.maxAgeInHours = extra.maxAgeInHours;
  const data = await postJson("/api/songs/search", {
    searchQuery,
    pageParam: 0,
    pageSize: PAGE_SIZE,
  });
  const songs = Array.isArray(data.data) ? data.data : [];
  return {
    items: songs.map(formatSong).filter((item) => item.id && item.title),
    hasMore: false,
  };
}

async function getLyric(item) {
  const raw = item.extra && item.extra.rawLrc;
  return raw ? { rawLrc: raw } : null;
}

export const music = {
  search,
  getMediaSource,
  getTopLists,
  getTopListDetail,
  getLyric,
};
