// ==LeTVPlugin==
// {
//   "id": "music-navidrome",
//   "name": "Navidrome",
//   "version": 1,
//   "api": 2,
//   "provides": ["music"],
//   "description": "连接自建 Navidrome/Subsonic 音乐服务器（由 MusicFree Navidrome 插件改造）",
//   "hosts": ["*"],
//   "fields": [
//     { "name": "url", "kind": "url", "label": "服务器地址" },
//     { "name": "username", "kind": "text", "label": "用户名" },
//     { "name": "password", "kind": "secret", "label": "密码" }
//   ],
//   "translations": {
//     "en": {
//       "description": "Connect to a self-hosted Navidrome/Subsonic server (ported from the MusicFree plugin)",
//       "fields": {
//         "url": "Server address",
//         "username": "Username",
//         "password": "Password"
//       }
//     }
//   }
// }
// ==/LeTVPlugin==

const PAGE_SIZE = 25;

function baseUrl() {
  let url = String(config.url || "").trim().replace(/\/+$/, "");
  if (!url) throw new Error("Navidrome server URL is not configured");
  if (!url.startsWith("http://") && !url.startsWith("https://")) url = `http://${url}`;
  return url;
}

function authParams() {
  const username = String(config.username || "").trim();
  const password = String(config.password || "");
  if (!username || !password) throw new Error("Navidrome username or password is not configured");
  // Subsonic token auth: random salt + MD5(password + salt).
  const salt = String(Math.random()).slice(2);
  return {
    u: username,
    s: salt,
    t: util.hash("md5", `${password}${salt}`),
    c: "LeTV",
    v: "1.16.1",
    f: "json",
  };
}

function query(params) {
  const parts = [];
  for (const key of Object.keys(params || {})) {
    const value = params[key];
    if (value === undefined || value === null || value === "") continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return parts.join("&");
}

async function subsonic(path, params) {
  const all = { ...authParams(), ...(params || {}) };
  const url = `${baseUrl()}/rest/${path}?${query(all)}`;
  const text = await http.get(url, { accept: "application/json" });
  const json = JSON.parse(text);
  const response = json && json["subsonic-response"];
  if (!response) throw new Error("Navidrome returned an unexpected response");
  if (response.status === "failed") {
    throw new Error((response.error && response.error.message) || "Navidrome request failed");
  }
  return response;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function formatSong(song) {
  const extra = {};
  if (song.suffix) extra.suffix = song.suffix;
  if (song.bitRate) extra.bitRate = song.bitRate;
  return {
    id: String(song.id == null ? "" : song.id),
    title: song.title || song.name || "",
    artist: song.artist || "",
    album: song.album || "",
    artwork: song.coverArt != null ? `${baseUrl()}/rest/getCoverArt?${query({
      ...authParams(),
      id: song.coverArt,
      size: 300,
    })}` : undefined,
    duration: Number(song.duration) || 0,
    extra,
  };
}

function formatAlbum(album) {
  return {
    id: String(album.id == null ? "" : album.id),
    title: album.name || album.title || "",
    artist: album.artist || "",
    artwork: album.coverArt != null ? `${baseUrl()}/rest/getCoverArt?${query({
      ...authParams(),
      id: album.coverArt,
      size: 300,
    })}` : undefined,
    extra: { songCount: album.songCount || 0, year: album.year || 0 },
  };
}

async function search(keyword, page, kind) {
  const offset = Math.max(0, (page - 1) * PAGE_SIZE);
  if (kind === "album") {
    const response = await subsonic("search2", {
      query: keyword,
      albumCount: PAGE_SIZE,
      albumOffset: offset,
      artistCount: 0,
      songCount: 0,
    });
    const albums = asArray(response.searchResult2 && response.searchResult2.album);
    return { items: albums.map(formatAlbum), hasMore: albums.length >= PAGE_SIZE };
  }
  const response = await subsonic("search2", {
    query: keyword,
    songCount: PAGE_SIZE,
    songOffset: offset,
    albumCount: 0,
  });
  const songs = asArray(response.searchResult2 && response.searchResult2.song);
  return { items: songs.map(formatSong), hasMore: songs.length >= PAGE_SIZE };
}

async function getAlbumInfo(albumItem) {
  const response = await subsonic("getAlbum", { id: albumItem.id });
  const album = response.album || {};
  return {
    items: asArray(album.song).map(formatSong),
    hasMore: false,
  };
}

async function getMediaSource(item) {
  const params = { ...authParams(), id: item.id };
  return {
    url: `${baseUrl()}/rest/stream?${query(params)}`,
  };
}

export const music = {
  search,
  getMediaSource,
  getAlbumInfo,
};
