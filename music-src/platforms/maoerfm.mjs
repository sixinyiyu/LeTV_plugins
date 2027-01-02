// Self-hosted Maoer FM adapter (audio and drama search, album episodes, playback).
import { mtvArray, mtvInt, mtvJson, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvGetResponse, mtvResponseText } from "../shared/net.mjs";

const MTV_MAOER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/109.0.0.0 Safari/537.36 Edg/109.0.1518.61";
const MTV_MAOER_PAGE_SIZE = 30;

function mtvMaoerHeaders(referer) {
  return {
    "user-agent": MTV_MAOER_UA,
    accept: "application/json",
    referer: referer || "https://www.missevan.com/sound/search",
  };
}

async function mtvMaoerJson(url, headers) {
  const response = await mtvGetResponse(url, headers || mtvMaoerHeaders(), { timeoutMs: 9000 });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error(`Maoer FM HTTP ${response ? response.status : 0}`);
  }
  const parsed = mtvJson(mtvResponseText(response));
  if (!parsed || typeof parsed !== "object") throw new Error("Maoer FM returned invalid JSON");
  return parsed;
}

function mtvMaoerValid(item) {
  return Boolean(item) && String(item.pay_type) === "0";
}

function mtvMaoerDuration(value) {
  const n = Number(value) || 0;
  return n > 10000 ? Math.round(n / 1000) : Math.round(n);
}

function mtvMaoerFormatMusic(item) {
  const extra = {};
  if (item.user_id !== undefined && item.user_id !== null) extra.userId = item.user_id;
  return {
    id: String(item.id === undefined || item.id === null ? "" : item.id),
    title: item.soundstr || "",
    artist: item.username || "",
    artwork: item.front_cover || undefined,
    duration: mtvMaoerDuration(item.duration),
    extra,
  };
}

function mtvMaoerFormatAlbum(item) {
  return {
    id: String(item.id === undefined || item.id === null ? "" : item.id),
    title: item.name || "",
    artist: item.author || item.username || "",
    artwork: item.cover || item.front_cover || undefined,
    extra: { description: item.abstract || "" },
  };
}

function mtvMaoerPagination(data, page) {
  const info = mtvObject(data.info) || {};
  const pagination = mtvObject(info.pagination) || {};
  return {
    info,
    hasMore: Number(pagination.p || page) < Number(pagination.maxpage || 0),
  };
}

export async function maoerfmSearch(keyword, page = 1, kind = "music") {
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const pageNumber = Math.max(1, mtvInt(page, 1));
  if (String(kind || "music") === "album") {
    const data = await mtvMaoerJson(
      `https://www.missevan.com/dramaapi/search${mtvQuery({ s: query, page: pageNumber })}`,
    );
    const { info, hasMore } = mtvMaoerPagination(data, pageNumber);
    return {
      items: mtvArray(info.Datas).filter(mtvMaoerValid).map(mtvMaoerFormatAlbum),
      hasMore,
    };
  }
  const data = await mtvMaoerJson(
    `https://www.missevan.com/sound/getsearch${mtvQuery({
      s: query,
      p: pageNumber,
      type: 3,
      page_size: MTV_MAOER_PAGE_SIZE,
    })}`,
  );
  const { info, hasMore } = mtvMaoerPagination(data, pageNumber);
  return {
    items: mtvArray(info.Datas).filter(mtvMaoerValid).map(mtvMaoerFormatMusic),
    hasMore,
  };
}

export async function maoerfmAlbum(albumItem) {
  const id = mtvText(albumItem && albumItem.id);
  if (!id) return { items: [], hasMore: false };
  const data = await mtvMaoerJson(
    `https://www.missevan.com/dramaapi/getdrama${mtvQuery({ drama_id: id })}`,
    mtvMaoerHeaders(`https://www.missevan.com/mdrama/${id}`),
  );
  const episodes = mtvArray(
    data.info && data.info.episodes && data.info.episodes.episode,
  );
  return {
    items: episodes
      .filter(mtvMaoerValid)
      .map((item) => ({ ...mtvMaoerFormatMusic(item), artwork: albumItem && albumItem.artwork })),
    hasMore: false,
  };
}

export async function maoerfmMedia(item, quality) {
  const id = mtvText(item && item.id);
  if (!id) throw new Error("Maoer FM item id is missing");
  const data = await mtvMaoerJson(
    `https://www.missevan.com/sound/getsound${mtvQuery({ soundid: id })}`,
    mtvMaoerHeaders(`https://www.missevan.com/sound/player?id=${encodeURIComponent(id)}`),
  );
  const sound = mtvObject(data.info && data.info.sound);
  if (!sound) throw new Error("Maoer FM returned no sound");
  const chosen =
    quality === "low" ? sound.soundurl_128 || sound.soundurl : sound.soundurl || sound.soundurl_128;
  if (!chosen) throw new Error("Maoer FM returned no audio URL");
  return { url: String(chosen) };
}

export const maoerfmAdapter = {
  id: "maoerfm",
  name: "猫耳FM",
  search: maoerfmSearch,
  media: maoerfmMedia,
  album: maoerfmAlbum,
};
