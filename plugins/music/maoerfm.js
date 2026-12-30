// ==LeTVPlugin==
// {
//   "id": "music-maoerfm",
//   "name": "猫耳FM",
//   "version": 1,
//   "api": 2,
//   "provides": ["music"],
//   "description": "搜索并播放猫耳FM音频与广播剧（由 MusicFree 猫耳FM插件改造）",
//   "hosts": ["www.missevan.com"],
//   "translations": {
//     "en": {
//       "name": "Maoer FM",
//       "description": "Search and play Maoer FM audio and dramas (ported from the MusicFree plugin)"
//     }
//   }
// }
// ==/LeTVPlugin==

const PAGE_SIZE = 30;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36 Edg/109.0.1518.61";

const JSON_HEADERS = {
  "user-agent": UA,
  accept: "application/json",
  referer: "https://www.missevan.com/sound/search",
};

function query(params) {
  const parts = [];
  for (const key of Object.keys(params || {})) {
    const value = params[key];
    if (value === undefined || value === null || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

async function getJson(url, headers) {
  const text = await http.get(url, headers || JSON_HEADERS);
  return JSON.parse(text);
}

function validMusic(item) {
  return String(item && item.pay_type) === "0";
}

function durationSeconds(value) {
  const n = Number(value) || 0;
  return n > 10000 ? Math.round(n / 1000) : Math.round(n);
}

function formatMusic(item) {
  const extra = {};
  if (item.user_id != null) extra.userId = item.user_id;
  return {
    id: String(item.id == null ? "" : item.id),
    title: item.soundstr || "",
    artist: item.username || "",
    artwork: item.front_cover || undefined,
    duration: durationSeconds(item.duration),
    extra,
  };
}

function formatAlbum(item) {
  return {
    id: String(item.id == null ? "" : item.id),
    title: item.name || "",
    artist: item.author || item.username || "",
    artwork: item.cover || item.front_cover || undefined,
    extra: { description: item.abstract || "" },
  };
}

async function searchMusic(keyword, page) {
  const url = `https://www.missevan.com/sound/getsearch${query({
    s: keyword,
    p: page,
    type: 3,
    page_size: PAGE_SIZE,
  })}`;
  const data = await getJson(url, JSON_HEADERS);
  const info = data.info || {};
  const pagination = info.pagination || {};
  return {
    items: (info.Datas || []).filter(validMusic).map(formatMusic),
    hasMore: Number(pagination.p || page) < Number(pagination.maxpage || 0),
  };
}

async function searchAlbum(keyword, page) {
  const url = `https://www.missevan.com/dramaapi/search${query({ s: keyword, page })}`;
  const data = await getJson(url, JSON_HEADERS);
  const info = data.info || {};
  const pagination = info.pagination || {};
  return {
    items: (info.Datas || []).filter(validMusic).map(formatAlbum),
    hasMore: Number(pagination.p || page) < Number(pagination.maxpage || 0),
  };
}

async function search(keyword, page, kind) {
  if (kind === "album") return searchAlbum(keyword, page);
  return searchMusic(keyword, page);
}

async function getAlbumInfo(albumItem) {
  const url = `https://www.missevan.com/dramaapi/getdrama${query({ drama_id: albumItem.id })}`;
  const data = await getJson(url, {
    "user-agent": UA,
    accept: "application/json",
    referer: `https://www.missevan.com/mdrama/${albumItem.id}`,
  });
  const episodes = (data.info && data.info.episodes && data.info.episodes.episode) || [];
  return {
    items: episodes.filter(validMusic).map((item) => ({
      ...formatMusic(item),
      artwork: albumItem.artwork,
    })),
    hasMore: false,
  };
}

async function getMediaSource(item, quality) {
  const url = `https://www.missevan.com/sound/getsound${query({ soundid: item.id })}`;
  const data = await getJson(url, {
    "user-agent": UA,
    accept: "application/json",
    referer: `https://www.missevan.com/sound/player?id=${encodeURIComponent(item.id)}`,
  });
  const sound = data.info && data.info.sound;
  if (!sound) throw new Error("Maoer FM returned no sound");
  const chosen = quality === "low" ? sound.soundurl_128 || sound.soundurl : sound.soundurl || sound.soundurl_128;
  if (!chosen) throw new Error("Maoer FM returned no audio URL");
  return { url: chosen };
}

export const music = {
  search,
  getMediaSource,
  getAlbumInfo,
};
