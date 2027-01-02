// Self-hosted Bilibili music adapter (search, playback, albums, uploader works and rankings).
import { mtvArray, mtvInt, mtvJson, mtvNumber, mtvObject, mtvQuery, mtvText } from "../shared/base.mjs";
import { mtvHmac, mtvMd5 } from "../shared/crypto.mjs";
import { mtvRequest, mtvResponseText } from "../shared/net.mjs";

const MTV_BILI_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";
const MTV_BILI_PAGE_SIZE = 20;

const MTV_BILI_JSON_HEADERS = {
  "user-agent": MTV_BILI_UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
};

const MTV_BILI_SEARCH_HEADERS = {
  ...MTV_BILI_JSON_HEADERS,
  origin: "https://search.bilibili.com",
  referer: "https://search.bilibili.com/",
};

function mtvBiliHeaders(referer) {
  return {
    ...MTV_BILI_JSON_HEADERS,
    referer: referer || "https://www.bilibili.com/",
  };
}

async function mtvBiliJson(url, options = {}) {
  const response = await mtvRequest({
    url,
    method: options.method || "GET",
    headers: options.headers || MTV_BILI_JSON_HEADERS,
    body: options.body,
    timeoutMs: 9000,
  });
  if (!response || response.status < 200 || response.status >= 300) {
    throw new Error(`Bilibili HTTP ${response ? response.status : 0}`);
  }
  const parsed = mtvJson(mtvResponseText(response));
  if (!parsed || typeof parsed !== "object") throw new Error("Bilibili returned invalid JSON");
  return parsed;
}

function mtvBiliDecodeEntity(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number.parseInt(dec, 10)));
}

function mtvBiliCleanTitle(title) {
  return mtvBiliDecodeEntity(String(title || "").replace(/<em[^>]*>|<\/em>/g, "")).trim();
}

function mtvBiliDuration(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string") {
    const parts = value.split(":").map((part) => Number(part) || 0);
    return parts.reduce((total, part) => total * 60 + part, 0);
  }
  return 0;
}

function mtvBiliArtwork(pic) {
  if (!pic) return undefined;
  const value = String(pic);
  return value.startsWith("//") ? `https:${value}` : value;
}

function mtvBiliFormatMedia(result) {
  if (!result || typeof result !== "object") return null;
  const title = mtvBiliCleanTitle(result.title);
  const rawId =
    result.cid !== undefined && result.cid !== null
      ? result.cid
      : result.bvid !== undefined && result.bvid !== null
        ? result.bvid
        : result.aid;
  if (rawId === undefined || rawId === null || rawId === "" || !title) return null;
  const extra = {};
  if (result.aid !== undefined && result.aid !== null) extra.aid = result.aid;
  if (result.bvid !== undefined && result.bvid !== null) extra.bvid = result.bvid;
  if (result.cid !== undefined && result.cid !== null) extra.cid = result.cid;
  return {
    id: String(rawId),
    title,
    artist: mtvText(result.author) || mtvText(result.owner && result.owner.name),
    album: mtvText(result.bvid) || mtvText(result.aid),
    artwork: mtvBiliArtwork(result.pic || result.cover),
    duration: mtvBiliDuration(result.duration),
    extra,
  };
}

async function mtvBiliSearchBase(keyword, page, searchType) {
  const params = {
    page,
    page_size: MTV_BILI_PAGE_SIZE,
    keyword,
    search_type: searchType,
  };
  const data = await mtvBiliJson(`https://api.bilibili.com/x/web-interface/search/type${mtvQuery(params)}`, {
    headers: MTV_BILI_SEARCH_HEADERS,
  });
  if (mtvInt(data.code, -1) !== 0) throw new Error(mtvText(data.message) || "Bilibili search failed");
  return mtvObject(data.data) || {};
}

async function mtvBiliView(bvid, aid) {
  const params = bvid ? { bvid } : { aid };
  const data = await mtvBiliJson(`https://api.bilibili.com/x/web-interface/view${mtvQuery(params)}`, {
    headers: mtvBiliHeaders(),
  });
  if (mtvInt(data.code, -1) !== 0) throw new Error(mtvText(data.message) || "Bilibili view failed");
  return mtvObject(data.data) || {};
}

const MTV_BILI_MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14,
  39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56,
  59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

function mtvBiliMixinKey(raw) {
  let out = "";
  for (const index of MTV_BILI_MIXIN_KEY_ENC_TAB) {
    const ch = raw.charAt(index);
    if (ch) out += ch;
  }
  return out.slice(0, 32);
}

async function mtvBiliWbiKeys() {
  const ts = Math.floor(Date.now() / 1000);
  const hexSign = mtvHmac("sha256", "XgwSnGZ1p", `ts${ts}`);
  const params = {
    key_id: "ec02",
    hexsign: hexSign,
    "context[ts]": ts,
    csrf: "",
  };
  const data = await mtvBiliJson(
    `https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket${mtvQuery(params)}`,
    {
      method: "POST",
      headers: {
        "user-agent": "Mozilla/5.0 (X11; Linux x86_64; rv:109.0) Gecko/20100101 Firefox/115.0",
        referer: "https://space.bilibili.com/",
      },
      body: "",
    },
  );
  const nav = data && data.data && data.data.nav;
  if (!nav || !nav.img || !nav.sub) throw new Error("Bilibili WBI keys unavailable");
  const img = String(nav.img);
  const sub = String(nav.sub);
  return {
    img: img.slice(img.lastIndexOf("/") + 1, img.lastIndexOf(".")),
    sub: sub.slice(sub.lastIndexOf("/") + 1, sub.lastIndexOf(".")),
  };
}

async function mtvBiliSignedParams(params) {
  const keys = await mtvBiliWbiKeys();
  const key = mtvBiliMixinKey(keys.img + keys.sub);
  const sorted = Object.keys(params).sort();
  const parts = [];
  for (const name of sorted) {
    let value = params[name];
    if (typeof value === "string") value = value.replace(/[!'()*]/g, "");
    if (value === undefined || value === null) continue;
    parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  const joined = parts.join("&");
  const wRid = mtvMd5(joined + key);
  return `${joined}&w_rid=${wRid}`;
}

export async function bilibiliSearch(keyword, page = 1, kind = "music") {
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const pageNumber = Math.max(1, mtvInt(page, 1));
  const type = String(kind || "music");
  if (type === "artist") {
    const data = await mtvBiliSearchBase(query, pageNumber, "bili_user");
    const users = Array.isArray(data.result) ? data.result : [];
    return {
      items: users
        .map((user) => {
          if (!user || typeof user !== "object" || user.mid === undefined || user.mid === null) return null;
          return {
            id: String(user.mid),
            title: mtvText(user.uname),
            artist: mtvText(user.uname),
            artwork: mtvBiliArtwork(user.upic),
            extra: { mid: user.mid },
          };
        })
        .filter(Boolean),
      hasMore: mtvInt(data.numResults, 0) > pageNumber * MTV_BILI_PAGE_SIZE,
    };
  }
  const data = await mtvBiliSearchBase(query, pageNumber, "video");
  const videos = Array.isArray(data.result) ? data.result : [];
  return {
    items: videos.map(mtvBiliFormatMedia).filter(Boolean),
    hasMore: mtvInt(data.numResults, 0) > pageNumber * MTV_BILI_PAGE_SIZE,
  };
}

export async function bilibiliMedia(item, quality) {
  const extra = mtvObject(item && item.extra) || {};
  let cid = extra.cid;
  if (cid === undefined || cid === null || cid === "") {
    const view = await mtvBiliView(extra.bvid, extra.aid);
    cid = view.cid;
  }
  if (cid === undefined || cid === null || cid === "") throw new Error("Bilibili cid unavailable");
  const params = extra.bvid ? { bvid: extra.bvid, cid, fnval: 16 } : { aid: extra.aid, cid, fnval: 16 };
  const data = await mtvBiliJson(`https://api.bilibili.com/x/player/playurl${mtvQuery(params)}`, {
    headers: mtvBiliHeaders(`https://www.bilibili.com/video/${extra.bvid || extra.aid || ""}`),
  });
  if (mtvInt(data.code, -1) !== 0) throw new Error(mtvText(data.message) || "Bilibili playurl failed");
  const play = mtvObject(data.data) || {};
  let url = "";
  if (play.dash && Array.isArray(play.dash.audio) && play.dash.audio.length > 0) {
    const audios = play.dash.audio
      .filter(Boolean)
      .slice()
      .sort((a, b) => mtvNumber(a.bandwidth, 0) - mtvNumber(b.bandwidth, 0));
    const len = audios.length;
    const chosenIndex =
      quality === "low"
        ? 0
        : quality === "standard"
          ? Math.min(1, len - 1)
          : quality === "high"
            ? Math.min(2, len - 1)
            : len - 1;
    const chosen = audios[Math.max(0, chosenIndex)] || audios[len - 1];
    url = mtvText(chosen && (chosen.baseUrl || chosen.base_url));
  } else if (play.durl && play.durl.length > 0) {
    url = mtvText(play.durl[0] && play.durl[0].url);
  }
  if (!/^https?:\/\//i.test(url)) throw new Error("Bilibili returned no audio URL");
  return {
    url,
    headers: {
      "user-agent": MTV_BILI_UA,
      referer: `https://www.bilibili.com/video/${extra.bvid || extra.aid || ""}`,
    },
  };
}

export async function bilibiliAlbum(albumItem) {
  const extra = mtvObject(albumItem && albumItem.extra) || {};
  const view = await mtvBiliView(extra.bvid, extra.aid);
  if (Array.isArray(view.pages) && view.pages.length > 1) {
    return {
      items: view.pages
        .map((part) => {
          if (!part || typeof part !== "object") return null;
          return {
            id: String(part.cid),
            title: mtvText(part.part) || mtvText(albumItem.title),
            artist: mtvText(albumItem.artist),
            album: mtvText(albumItem.title),
            artwork: albumItem.artwork,
            duration: mtvBiliDuration(part.duration),
            extra: { ...extra, cid: part.cid },
          };
        })
        .filter(Boolean),
      hasMore: false,
    };
  }
  return {
    items: [
      {
        ...albumItem,
        id: String(view.cid || (albumItem && albumItem.id) || ""),
        extra: { ...extra, cid: view.cid || extra.cid },
      },
    ],
    hasMore: false,
  };
}

export async function bilibiliArtistWorks(artistItem, page = 1) {
  const extra = mtvObject(artistItem && artistItem.extra) || {};
  const mid = extra.mid !== undefined && extra.mid !== null ? extra.mid : artistItem && artistItem.id;
  const pageNumber = Math.max(1, mtvInt(page, 1));
  const params = {
    mid,
    ps: 30,
    tid: 0,
    pn: pageNumber,
    web_location: 1550101,
    order_avoided: true,
    order: "pubdate",
    keyword: "",
    platform: "web",
    dm_img_list: "[]",
    dm_img_str: "V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ",
    dm_cover_img_str:
      "QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgR1RYIDE2NTAgKDB4MDAwMDFGOTEpIERpcmVjdDNEMTEgdnNfNV8wIHBzXzVfMCwgRDNEMTEpR29vZ2xlIEluYy4gKE5WSURJQS",
    dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
    wts: Math.floor(Date.now() / 1000),
  };
  const queryString = await mtvBiliSignedParams(params);
  const data = await mtvBiliJson(`https://api.bilibili.com/x/space/wbi/arc/search?${queryString}`, {
    headers: mtvBiliHeaders(`https://space.bilibili.com/${mid}/video`),
  });
  if (mtvInt(data.code, -1) !== 0) throw new Error(mtvText(data.message) || "Bilibili artist works failed");
  const list = mtvObject(data.data && data.data.list) || {};
  const vlist = mtvArray(list.vlist);
  const pageInfo = mtvObject(data.data && data.data.page) || {};
  const pageSize = mtvNumber(pageInfo.ps, 30);
  return {
    items: vlist.map(mtvBiliFormatMedia).filter(Boolean),
    hasMore: mtvNumber(pageInfo.pn, pageNumber) * pageSize < mtvNumber(pageInfo.count, 0),
  };
}

export async function bilibiliTopLists() {
  const groups = [
    {
      title: "入站必刷",
      items: [
        {
          id: "popular/precious?page_size=100&page=1",
          title: "入站必刷",
          artwork: "https://s1.hdslb.com/bfs/static/jinkela/popular/assets/icon_history.png",
        },
      ],
    },
  ];
  try {
    const weekly = await mtvBiliJson("https://api.bilibili.com/x/web-interface/popular/series/list", {
      headers: mtvBiliHeaders("https://www.bilibili.com/"),
    });
    const list = mtvArray(weekly && weekly.data && weekly.data.list);
    if (list.length > 0) {
      groups.push({
        title: "每周必看",
        items: list.slice(0, 8).map((entry) => ({
          id: `popular/series/one?number=${entry.number}`,
          title: mtvText(entry.subject),
          album: mtvText(entry.name),
          artwork: "https://s1.hdslb.com/bfs/static/jinkela/popular/assets/icon_weekly.png",
        })),
      });
    }
  } catch (_) {
    // A failed optional group must not break the static lists.
  }
  const boards = [
    ["ranking/v2?rid=0&type=all", "全站"],
    ["ranking/v2?rid=3&type=all", "音乐"],
    ["ranking/v2?rid=1&type=all", "动画"],
    ["ranking/v2?rid=119&type=all", "鬼畜"],
    ["ranking/v2?rid=168&type=all", "国创相关"],
    ["ranking/v2?rid=129&type=all", "舞蹈"],
    ["ranking/v2?rid=4&type=all", "游戏"],
    ["ranking/v2?rid=36&type=all", "知识"],
    ["ranking/v2?rid=188&type=all", "科技"],
  ];
  groups.push({
    title: "排行榜",
    items: boards.map(([id, title]) => ({
      id,
      title,
      artwork: "https://s1.hdslb.com/bfs/static/jinkela/popular/assets/icon_rank.png",
    })),
  });
  return groups;
}

export async function bilibiliTopListDetail(topListItem) {
  const id = mtvText(topListItem && topListItem.id);
  if (!id) return { items: [], hasMore: false };
  const data = await mtvBiliJson(`https://api.bilibili.com/x/web-interface/${id}`, {
    headers: mtvBiliHeaders("https://www.bilibili.com/"),
  });
  const list = mtvArray(data.data && data.data.list);
  return {
    items: list.map(mtvBiliFormatMedia).filter(Boolean),
    hasMore: false,
  };
}

export const bilibiliAdapter = {
  id: "bilibili",
  name: "B站音乐",
  search: bilibiliSearch,
  media: bilibiliMedia,
  album: bilibiliAlbum,
  artistWorks: bilibiliArtistWorks,
  topLists: bilibiliTopLists,
  topListDetail: bilibiliTopListDetail,
};
