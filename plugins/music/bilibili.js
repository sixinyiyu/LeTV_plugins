// ==LeTVPlugin==
// {
//   "id": "music-bilibili",
//   "name": "B站音乐",
//   "version": 1,
//   "api": 2,
//   "provides": ["music"],
//   "description": "搜索 Bilibili 视频/音频并播放（由 MusicFree bilibili 插件改造）",
//   "hosts": ["api.bilibili.com", "search.bilibili.com", "space.bilibili.com", "s1.hdslb.com"],
//   "translations": {
//     "en": {
//       "name": "Bilibili Music",
//       "description": "Search and play Bilibili videos/audio (ported from the MusicFree Bilibili plugin)"
//     }
//   }
// }
// ==/LeTVPlugin==

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36";
const PAGE_SIZE = 20;

const JSON_HEADERS = {
  "user-agent": UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
};

const SEARCH_HEADERS = {
  ...JSON_HEADERS,
  origin: "https://search.bilibili.com",
  referer: "https://search.bilibili.com/",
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

async function requestJson(url, options) {
  const res = await http.request({
    url,
    method: (options && options.method) || "GET",
    headers: (options && options.headers) || JSON_HEADERS,
    ...(options && options.body !== undefined ? { body: options.body } : {}),
    responseType: "text",
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Bilibili HTTP ${res.status}`);
  }
  return JSON.parse(res.body);
}

function decodeEntity(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

function cleanTitle(title) {
  return decodeEntity(String(title || "").replace(/<em[^>]*>|<\/em>/g, "")).trim();
}

function durationToSec(duration) {
  if (typeof duration === "number") return Math.round(duration);
  if (typeof duration === "string") {
    const parts = duration.split(":").map((value) => Number(value) || 0);
    return parts.reduce((total, value) => total * 60 + value, 0);
  }
  return 0;
}

function artworkOf(pic) {
  if (!pic) return undefined;
  return String(pic).startsWith("//") ? `https:${pic}` : String(pic);
}

function formatMedia(result) {
  const title = cleanTitle(result.title);
  const id = result.cid != null ? result.cid : result.bvid != null ? result.bvid : result.aid;
  const extra = {};
  if (result.aid != null) extra.aid = result.aid;
  if (result.bvid != null) extra.bvid = result.bvid;
  if (result.cid != null) extra.cid = result.cid;
  return {
    id: String(id == null ? "" : id),
    title,
    artist: result.author || (result.owner && result.owner.name) || "",
    album: result.bvid || String(result.aid || ""),
    artwork: artworkOf(result.pic || result.cover),
    duration: durationToSec(result.duration),
    extra,
  };
}

async function searchBase(keyword, page, searchType) {
  // Keep the query minimal: Bilibili's WAF returns HTTP 412 when the old full parameter set is sent.
  const params = {
    page,
    page_size: PAGE_SIZE,
    keyword,
    search_type: searchType,
  };
  const data = await requestJson(
    `https://api.bilibili.com/x/web-interface/search/type${query(params)}`,
    { headers: SEARCH_HEADERS },
  );
  if (data.code !== 0) throw new Error(data.message || "Bilibili search failed");
  return data.data || {};
}

function biliHeaders(referer) {
  return {
    "user-agent": UA,
    accept: "application/json, text/plain, */*",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
    referer: referer || "https://www.bilibili.com/",
  };
}

async function getView(bvid, aid) {
  const params = bvid ? { bvid } : { aid };
  const data = await requestJson(
    `https://api.bilibili.com/x/web-interface/view${query(params)}`,
    { headers: biliHeaders() },
  );
  if (data.code !== 0) throw new Error(data.message || "Bilibili view failed");
  return data.data || {};
}

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5,
  49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55,
  40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57,
  62, 11, 36, 20, 34, 44, 52,
];

function mixinKey(raw) {
  let out = "";
  for (const index of MIXIN_KEY_ENC_TAB) {
    const ch = raw.charAt(index);
    if (ch) out += ch;
  }
  return out.slice(0, 32);
}

async function wbiKeys() {
  const ts = Math.floor(Date.now() / 1000);
  const hexSign = util.hmac("sha256", "XgwSnGZ1p", `ts${ts}`);
  const params = {
    key_id: "ec02",
    hexsign: hexSign,
    "context[ts]": ts,
    csrf: "",
  };
  const data = await requestJson(
    `https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket${query(params)}`,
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

async function signedParams(params) {
  const keys = await wbiKeys();
  const key = mixinKey(keys.img + keys.sub);
  const sorted = Object.keys(params).sort();
  const parts = [];
  for (const name of sorted) {
    let value = params[name];
    if (typeof value === "string") value = value.replace(/[!'()*]/g, "");
    if (value === undefined || value === null) continue;
    parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
  }
  const joined = parts.join("&");
  const w_rid = util.hash("md5", joined + key);
  return `${joined}&w_rid=${w_rid}`;
}

async function getArtistWorks(artistItem, page) {
  const mid = artistItem.extra && artistItem.extra.mid != null ? artistItem.extra.mid : artistItem.id;
  const params = {
    mid,
    ps: 30,
    tid: 0,
    pn: page,
    web_location: 1550101,
    order_avoided: true,
    order: "pubdate",
    keyword: "",
    platform: "web",
    dm_img_list: "[]",
    dm_img_str: "V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ",
    dm_cover_img_str: "QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgR1RYIDE2NTAgKDB4MDAwMDFGOTEpIERpcmVjdDNEMTEgdnNfNV8wIHBzXzVfMCwgRDNEMTEpR29vZ2xlIEluYy4gKE5WSURJQS",
    dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
    wts: Math.floor(Date.now() / 1000),
  };
  const queryString = await signedParams(params);
  const data = await requestJson(
    `https://api.bilibili.com/x/space/wbi/arc/search?${queryString}`,
    { headers: biliHeaders(`https://space.bilibili.com/${mid}/video`) },
  );
  if (data.code !== 0) throw new Error(data.message || "Bilibili artist works failed");
  const list = (data.data && data.data.list) || {};
  const vlist = list.vlist || [];
  const pageInfo = data.data.page || {};
  return {
    items: vlist.map(formatMedia),
    hasMore: Number(pageInfo.pn || page) * Number(pageInfo.ps || 30) < Number(pageInfo.count || 0),
  };
}

async function search(keyword, page, kind) {
  const type = kind || "music";
  if (type === "artist") {
    const data = await searchBase(keyword, page, "bili_user");
    const users = data.result || [];
    return {
      items: users.map((user) => ({
        id: String(user.mid),
        title: user.uname || "",
        artist: user.uname || "",
        artwork: artworkOf(user.upic),
        extra: { mid: user.mid },
      })),
      hasMore: Number(data.numResults || 0) > page * PAGE_SIZE,
    };
  }
  const data = await searchBase(keyword, page, "video");
  const videos = Array.isArray(data.result) ? data.result : [];
  return {
    items: videos.map(formatMedia).filter((item) => item.id && item.title),
    hasMore: Number(data.numResults || 0) > page * PAGE_SIZE,
  };
}

async function getMediaSource(item, quality) {
  const extra = item.extra || {};
  let cid = extra.cid;
  if (cid == null) {
    const view = await getView(extra.bvid, extra.aid);
    cid = view.cid;
  }
  if (cid == null) throw new Error("Bilibili cid unavailable");
  const params = extra.bvid ? { bvid: extra.bvid, cid, fnval: 16 } : { aid: extra.aid, cid, fnval: 16 };
  const data = await requestJson(
    `https://api.bilibili.com/x/player/playurl${query(params)}`,
    { headers: biliHeaders(`https://www.bilibili.com/video/${extra.bvid || extra.aid || ""}`) },
  );
  if (data.code !== 0) throw new Error(data.message || "Bilibili playurl failed");
  const play = data.data || {};
  let url = "";
  if (play.dash && Array.isArray(play.dash.audio) && play.dash.audio.length > 0) {
    // Users may receive multiple audio bitrates; lowest is 64k and highest often 192k/320k.
    const audios = play.dash.audio.slice().sort((a, b) => (a.bandwidth || 0) - (b.bandwidth || 0));
    const len = audios.length;
    if (quality === "low") url = audios[0].baseUrl || audios[0].base_url;
    else if (quality === "standard") url = audios[Math.min(1, len - 1)].baseUrl || audios[Math.min(1, len - 1)].base_url;
    else if (quality === "high") url = audios[Math.min(2, len - 1)].baseUrl || audios[Math.min(2, len - 1)].base_url;
    else if (quality === "super") url = audios[len - 1].baseUrl || audios[len - 1].base_url;
    if (!url) url = audios[len - 1].baseUrl || audios[len - 1].base_url;
  } else if (play.durl && play.durl.length > 0) {
    url = play.durl[0].url;
  }
  if (!url) throw new Error("Bilibili returned no audio URL");
  return {
    url,
    headers: {
      "user-agent": UA,
      referer: `https://www.bilibili.com/video/${extra.bvid || extra.aid || ""}`,
    },
  };
}

async function getAlbumInfo(albumItem) {
  const extra = albumItem.extra || {};
  const view = await getView(extra.bvid, extra.aid);
  if (view.pages && view.pages.length > 1) {
    return {
      items: view.pages.map((part) => ({
        id: String(part.cid),
        title: part.part || albumItem.title,
        artist: albumItem.artist || "",
        album: albumItem.title,
        artwork: albumItem.artwork,
        duration: durationToSec(part.duration),
        extra: { ...extra, cid: part.cid },
      })),
      hasMore: false,
    };
  }
  return {
    items: [{
      ...albumItem,
      id: String(view.cid || albumItem.id),
      extra: { ...extra, cid: view.cid || extra.cid },
    }],
    hasMore: false,
  };
}

async function getTopLists() {
  const groups = [
    {
      title: "入站必刷",
      items: [{
        id: "popular/precious?page_size=100&page=1",
        title: "入站必刷",
        artwork: "https://s1.hdslb.com/bfs/static/jinkela/popular/assets/icon_history.png",
      }],
    },
  ];
  try {
    const weekly = await requestJson("https://api.bilibili.com/x/web-interface/popular/series/list", {
      headers: biliHeaders("https://www.bilibili.com/"),
    });
    const list = (weekly.data && weekly.data.list) || [];
    if (list.length > 0) {
      groups.push({
        title: "每周必看",
        items: list.slice(0, 8).map((entry) => ({
          id: `popular/series/one?number=${entry.number}`,
          title: entry.subject || "",
          album: entry.name || "",
          artwork: "https://s1.hdslb.com/bfs/static/jinkela/popular/assets/icon_weekly.png",
        })),
      });
    }
  } catch (error) {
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

async function getTopListDetail(topListItem) {
  const data = await requestJson(`https://api.bilibili.com/x/web-interface/${topListItem.id}`, {
    headers: biliHeaders("https://www.bilibili.com/"),
  });
  const list = (data.data && data.data.list) || [];
  return {
    items: list.map(formatMedia).filter((item) => item.id && item.title),
    hasMore: false,
  };
}

export const music = {
  search,
  getMediaSource,
  getAlbumInfo,
  getArtistWorks,
  getTopLists,
  getTopListDetail,
};
