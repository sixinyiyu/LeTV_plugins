// Self-hosted Navidrome/Subsonic adapter (search, albums, playlist-independent playback).
import { mtvArray, mtvConfig, mtvInt, mtvJson, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvMd5, mtvRandomHex } from "../shared/crypto.mjs";
import { mtvGetResponse, mtvResponseText } from "../shared/net.mjs";

const MTV_NAVIDROME_PAGE_SIZE = 25;

function mtvNavidromeBaseUrl(config) {
  let url = mtvText(config && config.url).replace(/\/+$/, "");
  if (!url) throw new Error("Navidrome server URL is not configured");
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url;
}

function mtvNavidromeAuthParams(config) {
  const username = mtvText(config && config.username);
  const password = config && config.password !== undefined && config.password !== null ? String(config.password) : "";
  if (!username || !password) throw new Error("Navidrome username or password is not configured");
  // Subsonic token auth: random salt + MD5(password + salt).
  const salt = mtvRandomHex(8);
  return {
    u: username,
    s: salt,
    t: mtvMd5(`${password}${salt}`),
    c: "LeTV",
    v: "1.16.1",
    f: "json",
  };
}

async function mtvNavidromeRequest(path, params, config) {
  const all = { ...mtvNavidromeAuthParams(config), ...(params || {}) };
  const url = `${mtvNavidromeBaseUrl(config)}/rest/${path}${mtvQuery(all)}`;
  const response = await mtvGetResponse(url, { accept: "application/json" }, { timeoutMs: 9000 });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error(`Navidrome HTTP ${response ? response.status : 0}`);
  }
  const json = mtvJson(mtvResponseText(response));
  const subsonic = json && json["subsonic-response"];
  if (!subsonic || typeof subsonic !== "object") throw new Error("Navidrome returned an unexpected response");
  if (subsonic.status === "failed") {
    throw new Error((subsonic.error && subsonic.error.message) || "Navidrome request failed");
  }
  return subsonic;
}

function mtvNavidromeCoverUrl(coverArt, config) {
  if (coverArt === undefined || coverArt === null) return undefined;
  return `${mtvNavidromeBaseUrl(config)}/rest/getCoverArt${mtvQuery({
    ...mtvNavidromeAuthParams(config),
    id: coverArt,
    size: 300,
  })}`;
}

function mtvNavidromeFormatSong(song, config) {
  const extra = {};
  if (song.suffix) extra.suffix = song.suffix;
  if (song.bitRate) extra.bitRate = song.bitRate;
  return {
    id: String(song.id === undefined || song.id === null ? "" : song.id),
    title: song.title || song.name || "",
    artist: song.artist || "",
    album: song.album || "",
    artwork: mtvNavidromeCoverUrl(song.coverArt, config),
    duration: Number(song.duration) || 0,
    extra,
  };
}

function mtvNavidromeFormatAlbum(album, config) {
  return {
    id: String(album.id === undefined || album.id === null ? "" : album.id),
    title: album.name || album.title || "",
    artist: album.artist || "",
    artwork: mtvNavidromeCoverUrl(album.coverArt, config),
    extra: { songCount: album.songCount || 0, year: album.year || 0 },
  };
}

export async function navidromeSearch(keyword, page = 1, kind = "music", config = mtvConfig()) {
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const pageNumber = Math.max(1, mtvInt(page, 1));
  const offset = Math.max(0, (pageNumber - 1) * MTV_NAVIDROME_PAGE_SIZE);
  if (String(kind || "music") === "album") {
    const response = await mtvNavidromeRequest(
      "search2",
      {
        query,
        albumCount: MTV_NAVIDROME_PAGE_SIZE,
        albumOffset: offset,
        artistCount: 0,
        songCount: 0,
      },
      config,
    );
    const albums = mtvArray(response.searchResult2 && response.searchResult2.album);
    return {
      items: albums.map((album) => mtvNavidromeFormatAlbum(album, config)),
      hasMore: albums.length >= MTV_NAVIDROME_PAGE_SIZE,
    };
  }
  const response = await mtvNavidromeRequest(
    "search2",
    {
      query,
      songCount: MTV_NAVIDROME_PAGE_SIZE,
      songOffset: offset,
      albumCount: 0,
    },
    config,
  );
  const songs = mtvArray(response.searchResult2 && response.searchResult2.song);
  return {
    items: songs.map((song) => mtvNavidromeFormatSong(song, config)),
    hasMore: songs.length >= MTV_NAVIDROME_PAGE_SIZE,
  };
}

export async function navidromeAlbum(albumItem, config = mtvConfig()) {
  const id = mtvText(albumItem && albumItem.id);
  if (!id) return { items: [], hasMore: false };
  const response = await mtvNavidromeRequest("getAlbum", { id }, config);
  const album = mtvObject(response.album) || {};
  return {
    items: mtvArray(album.song).map((song) => mtvNavidromeFormatSong(song, config)),
    hasMore: false,
  };
}

export async function navidromeMedia(item, quality, config = mtvConfig()) {
  const id = mtvText(item && item.id);
  if (!id) throw new Error("Navidrome item id is missing");
  const params = { ...mtvNavidromeAuthParams(config), id };
  return {
    url: `${mtvNavidromeBaseUrl(config)}/rest/stream${mtvQuery(params)}`,
  };
}

export async function navidromeValidate(config = mtvConfig()) {
  await mtvNavidromeRequest("ping", {}, config);
  return null;
}

export const navidromeAdapter = {
  id: "navidrome",
  name: "Navidrome",
  search: navidromeSearch,
  media: navidromeMedia,
  album: navidromeAlbum,
  validate: navidromeValidate,
};
