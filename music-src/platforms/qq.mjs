// Self-hosted QQ Music adapter: official search/vkey with QIMEI registration, falling back to
// verified public mirrors when anonymous requests are rate-limited or tracks are paid-only.
import {
  mtvArray,
  mtvBase64Bytes,
  mtvBytesBase64,
  mtvBytesHex,
  mtvBytesUtf8,
  mtvConfig,
  mtvHexBytes,
  mtvInt,
  mtvNormalizeQuality,
  mtvNumber,
  mtvObject,
  mtvQuery,
  mtvText,
  mtvUtf8Bytes,
} from "../shared/base.mjs";
import { mtvAesCbcBase64, mtvMd5, mtvRandomHex, mtvRsaPkcs1Hex } from "../shared/crypto.mjs";
import { mtvGetJsonSafe, mtvPostJsonSafe } from "../shared/net.mjs";
import { mtvThirdpartyQq } from "../shared/thirdparty.mjs";

const MTV_QQ_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const MTV_QQ_API = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const MTV_QQ_MOD_SEARCH = "music.search.SearchCgiService";
const MTV_QQ_METH_SEARCH = "DoSearchForQQMusicMobile";
const MTV_QQ_MOD_VKEY = "music.vkey.GetVkey";
const MTV_QQ_METH_VKEY = "UrlGetVkey";
const MTV_QQ_CV = "13020508";
const MTV_QQ_V = "13020508";
const MTV_QQ_UID = "3931641530";
const MTV_QQ_GUID = "1000000000";

const MTV_QQ_QIMEI_SECRET = "ZdJqM15EeO2zWc08";
const MTV_QQ_QIMEI_APP_KEY = "0AND0HD6FE4HY80F";
const MTV_QQ_QIMEI_PROXY = "https://api.tencentmusic.com/tme/trpc/proxy";
const MTV_QQ_QIMEI_APPID = "qimei_qq_android";
const MTV_QQ_QIMEI_SALT = "qimei_qq_androidpzAuCmaFAaFaHrdakPjLIEqKrGnSOOvH";
const MTV_QQ_APP_VERSION = "20.9.0.8";
const MTV_QQ_SDK_VERSION = "1.2.13.6";
const MTV_QQ_DEVICE_TOKEN_KEY = "lvcwmSYVr2Axv1gn";
const MTV_QQ_DEVICE_TOKEN_IV = "Zs0ntDqG2jyhKN0c";
const MTV_QQ_QIMEI_MODULUS =
  "c4231830a2eb5fc2827170641e79d80fec51bda9a22e4b4ab37d1f205a4ae44d928cda25879f66a3429051663312a127faf8a246bdaaf63918417e90d7c95b5908aa6a2d0f852e4a6770294a548ac1c2fe8f1f252fb826f4ac86ab9a00e7ce47d002a56e7c4b51eb889acc60ca6adbc9f72e81f4d31b1dd7464805264530ab1d";
const MTV_QQ_FALLBACK_Q36 = "6c9d3cd110abca9b16311cee10001e717614";
const MTV_QQ_HEX_CHARS = "0123456789abcdef";
const MTV_QQ_DEVICE_PARAMS =
  "aid=765213&app_id=765213&app_name=luna_music_car&version_code=101027&version_name=1.1.27&channel=BYD&sdk_aid=753999&caller_name=luna_open_sdk&device_id=D6FFLGFXOSYIPTWPCPQ572RYSWCGYTOHC6MSH7ZZK442ORVODB2Q01&device_platform=android&device_type=M2103K19C&os_version=13&iid=1738743626087440";

function mtvQqHeaders(cookie, extra = {}) {
  const headers = {
    Referer: "https://y.qq.com/",
    Origin: "https://y.qq.com",
    "Content-Type": "application/json",
    "User-Agent": MTV_QQ_UA,
    ...extra,
  };
  if (mtvText(cookie)) headers.Cookie = mtvText(cookie);
  return headers;
}

function mtvQqRandomChars(length, charset) {
  const hex = mtvRandomHex(Math.max(1, Math.ceil(length / 2)));
  let out = "";
  for (let index = 0; index < length; index += 1) {
    const digit = Number.parseInt(hex[index] || "0", 16);
    out += charset[digit % charset.length];
  }
  return out;
}

function mtvQqRandomInt(min, max) {
  const value = Number.parseInt(mtvRandomHex(4).slice(0, 8), 16);
  return min + (value % Math.max(1, max - min + 1));
}

function mtvQqNowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function mtvQqDateStamp(offsetSeconds = 0) {
  const date = new Date((mtvQqNowSeconds() + offsetSeconds) * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function mtvQqDateTime(offsetSeconds = 0) {
  const date = new Date((mtvQqNowSeconds() + offsetSeconds) * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  const seconds = String(date.getUTCSeconds()).padStart(2, "0");
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

function mtvQqRandomImei() {
  let head = "";
  for (let index = 0; index < 14; index += 1) head += String(mtvQqRandomInt(0, 9));
  let sum = 0;
  for (let index = 0; index < head.length; index += 1) {
    const digit = Number(head[index]);
    if (index % 2 === 1) {
      const doubled = digit * 2;
      sum += doubled > 9 ? doubled - 9 : doubled;
    } else {
      sum += digit;
    }
  }
  return `${head}${(10 - (sum % 10)) % 10}`;
}

function mtvQqRandomBeacon() {
  const stamp = `${mtvQqDateStamp().slice(0, 8)}01`;
  const r1 = String(mtvQqRandomInt(100000, 999999));
  const r2 = String(mtvQqRandomInt(100000000, 999999999));
  const special = new Set([1, 2, 13, 14, 17, 18, 21, 22, 25, 26, 29, 30, 33, 34, 37, 38]);
  let out = "";
  for (let index = 1; index <= 40; index += 1) {
    if (special.has(index)) out += `k${index}:${stamp}${r1}.${r2}`;
    else if (index === 3) out += "k3:0000000000000000";
    else if (index === 4) out += `k4:${mtvQqRandomChars(16, "123456789abcdef")}`;
    else out += `k${index}:${mtvQqRandomInt(0, 9999)}`;
    out += ";";
  }
  return out;
}

function mtvQqDevicePayload() {
  const androidId = mtvRandomHex(8);
  const oz = mtvAesCbcBase64(androidId, MTV_QQ_DEVICE_TOKEN_KEY, MTV_QQ_DEVICE_TOKEN_IV);
  const oo = mtvAesCbcBase64("V2408A", MTV_QQ_DEVICE_TOKEN_KEY, MTV_QQ_DEVICE_TOKEN_IV);
  const reserved = {
    harmony: "0",
    clone: "0",
    containe: "",
    oz,
    oo,
    kelong: "0",
    ip: "192.168.1.2",
    uptimes: mtvQqDateTime(-mtvQqRandomInt(0, 14400)),
    multiUser: "0",
    bod: "sun",
    brd: "vivo",
    dv: "PD2408",
    firstLevel: "35",
    manufact: "vivo",
    name: "V2408A",
    host: "comdg01150014",
    kernel:
      "Linux localhost 6.6.89-android15-8-g1f71897ac249-abogki467805059-4k #1 SMP PREEMPT Thu Dec 11 01:56:00 UTC 2025 aarch64",
    pre: "0",
    av: MTV_QQ_APP_VERSION,
    ch: "",
  };
  const payload = {
    androidId,
    platformId: 1,
    appKey: MTV_QQ_QIMEI_APP_KEY,
    appVersion: MTV_QQ_APP_VERSION,
    beaconIdSrc: mtvQqRandomBeacon(),
    brand: "vivo",
    channelId: "10003505",
    cid: "",
    imei: mtvQqRandomImei(),
    imsi: "",
    mac: "",
    model: "V2408A",
    networkType: "wifi",
    oaid: "",
    osVersion: "Android 15,level 35",
    qimei: "",
    qimei36: "",
    sdkVersion: MTV_QQ_SDK_VERSION,
    targetSdkVersion: "30",
    audit: "",
    userId: "{}",
    packageId: "com.tencent.qqmusic",
    deviceType: "Phone",
    sdkName: "",
    reserved: JSON.stringify(reserved),
  };
  return JSON.stringify(payload);
}

async function mtvQqRegisterQimei() {
  try {
    const cryptKey = mtvQqRandomChars(16, MTV_QQ_HEX_CHARS);
    const nonce = mtvQqRandomChars(16, MTV_QQ_HEX_CHARS);
    const timestamp = mtvQqNowSeconds();
    const rsaHex = mtvRsaPkcs1Hex(mtvUtf8Bytes(cryptKey), MTV_QQ_QIMEI_MODULUS);
    if (!rsaHex) return "";
    const key = mtvBytesBase64(mtvHexBytes(rsaHex));
    const params = mtvAesCbcBase64(mtvQqDevicePayload(), cryptKey, cryptKey);
    const extra = JSON.stringify({ appKey: MTV_QQ_QIMEI_APP_KEY });
    const sign = mtvMd5(`${key}${params}${timestamp * 1000}${nonce}${MTV_QQ_QIMEI_SECRET}${extra}`);
    const headerSign = mtvMd5(`${MTV_QQ_QIMEI_SALT}${timestamp}`);
    const body = JSON.stringify({
      app: 0,
      os: 1,
      qimeiParams: {
        key,
        params,
        time: String(timestamp),
        nonce,
        sign,
        extra,
      },
    });
    const root = await mtvPostJsonSafe(MTV_QQ_QIMEI_PROXY, body, {
      Host: "api.tencentmusic.com",
      method: "GetQimei",
      service: "trpc.tme_datasvr.qimeiproxy.QimeiProxy",
      appid: MTV_QQ_QIMEI_APPID,
      sign: headerSign,
      "user-agent": "QQMusic",
      timestamp: String(timestamp),
      "Content-Type": "application/json",
    });
    if (!root) return "";
    const innerRaw = root.data;
    let inner = null;
    if (typeof innerRaw === "string") inner = JSON.parse(innerRaw);
    else if (innerRaw && typeof innerRaw === "object") inner = innerRaw;
    if (!inner) return "";
    const data = mtvObject(inner.data);
    return data ? mtvText(data.q36) : mtvText(inner.q36);
  } catch (_) {
    return "";
  }
}

function mtvQqQimei36() {
  const cache = globalThis.__letvQqQimei36;
  if (typeof cache === "string" && cache) return cache;
  return "";
}

async function mtvQqEnsureQimei36() {
  const cached = mtvQqQimei36();
  if (cached) return cached;
  let value = await mtvQqRegisterQimei();
  if (!value) value = MTV_QQ_FALLBACK_Q36;
  try {
    globalThis.__letvQqQimei36 = value;
  } catch (_) {
    // ignore read-only global
  }
  return value;
}

function mtvQqSearchId() {
  const first = mtvQqRandomInt(1, 19) * 18014398509481984;
  const second = mtvQqRandomInt(0, 4194303) * 4294967296;
  return String(first + second + (mtvQqNowSeconds() % 86400));
}

async function mtvQqComm(qimei, ct) {
  return JSON.stringify({
    ct,
    cv: MTV_QQ_CV,
    v: MTV_QQ_V,
    QIMEI36: qimei,
    tmeAppID: "qqmusic",
    format: "json",
    inCharset: "-utf-8",
    outCharset: "-utf-8",
    uid: MTV_QQ_UID,
  });
}

function mtvQqAlbumCover(albumMid) {
  const mid = mtvText(albumMid);
  return mid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${mid}.jpg` : "";
}

function mtvQqSongFromOfficial(song) {
  if (!song || typeof song !== "object") return null;
  const mid = mtvText(song.mid);
  const name = mtvText(song.name);
  if (!mid || !name) return null;
  const file = mtvObject(song.file) || {};
  const pay = mtvObject(song.pay) || {};
  const payDown = mtvInt(pay.pay_down, 0);
  const tiers = [
    ["F000", "size_flac", "flac"],
    ["A000", "size_ape", "ape"],
    ["M800", "size_320mp3", "mp3"],
    ["O600", "size_192ogg", "ogg"],
    ["M500", "size_128mp3", "mp3"],
  ];
  let prefix = "";
  let ext = "";
  let sizeBytes = 0;
  for (const [tierPrefix, sizeKey, tierExt] of tiers) {
    const size = mtvNumber(file[sizeKey], 0);
    if (size > 0 && payDown === 0) {
      prefix = tierPrefix;
      ext = tierExt;
      sizeBytes = size;
      break;
    }
  }
  if (!prefix) {
    for (const [tierPrefix, sizeKey, tierExt] of tiers) {
      const size = mtvNumber(file[sizeKey], 0);
      if (size > 0) {
        prefix = tierPrefix;
        ext = tierExt;
        sizeBytes = size;
        break;
      }
    }
  }
  if (!prefix) prefix = "M500";
  let artist = "";
  const singers = mtvArray(song.singer);
  for (const entry of singers) {
    const singer = mtvObject(entry);
    const value = singer ? mtvText(singer.name) : "";
    if (!value) continue;
    artist = artist ? `${artist}/${value}` : value;
  }
  const albumObj = mtvObject(song.album);
  const album = albumObj ? mtvText(albumObj.name) : "";
  let albumMid = albumObj ? mtvText(albumObj.mid) || mtvText(albumObj.albummid) : "";
  if (!albumMid) albumMid = mtvText(song.albummid);
  const duration = mtvNumber(song.interval, 0);
  const result = { id: `${mid}#${prefix}`, title: name };
  if (artist) result.artist = artist;
  if (album) result.album = album;
  const artwork = mtvQqAlbumCover(albumMid);
  if (artwork) result.artwork = artwork;
  if (duration > 0) result.duration = Math.round(duration);
  result.extra = {
    platform: "qq",
    mid,
    prefix,
    ext,
    sizeBytes: sizeBytes > 0 ? sizeBytes : undefined,
  };
  return result;
}

async function mtvQqOfficialSearch(keyword, limit, page, cookie) {
  const qimei = await mtvQqEnsureQimei36();
  const pageNum = Math.max(1, mtvInt(page, 1));
  const payload = JSON.stringify({
    searchid: mtvQqSearchId(),
    query: keyword,
    search_type: 0,
    num_per_page: limit,
    page_num: pageNum,
    highlight: 1,
    grp: 1,
  });
  const moduleKey = `${MTV_QQ_MOD_SEARCH}.${MTV_QQ_METH_SEARCH}`;
  const body = JSON.stringify({
    comm: JSON.parse(await mtvQqComm(qimei, "11")),
    [moduleKey]: {
      module: MTV_QQ_MOD_SEARCH,
      method: MTV_QQ_METH_SEARCH,
      param: JSON.parse(payload),
    },
  });
  const root = await mtvPostJsonSafe(MTV_QQ_API, body, mtvQqHeaders(cookie));
  if (!root) return [];
  const module = mtvObject(root[moduleKey]);
  const data = module ? mtvObject(module.data) : null;
  if (!data || mtvInt(data.code, 0) !== 0) return [];
  const bodyData = mtvObject(data.body);
  const songs = bodyData ? mtvArray(bodyData.item_song) : [];
  return songs.map(mtvQqSongFromOfficial).filter(Boolean);
}

function mtvQqParseInterval(raw) {
  const text = mtvText(raw);
  if (!text) return 0;
  const chinese = text.match(/(\d+)\s*分\s*(\d+)\s*秒/);
  if (chinese) return Number.parseInt(chinese[1], 10) * 60 + Number.parseInt(chinese[2], 10);
  const colon = text.match(/^(\d+):(\d+)$/);
  if (colon) return Number.parseInt(colon[1], 10) * 60 + Number.parseInt(colon[2], 10);
  const onlyMinutes = text.match(/^(\d+)\s*分$/);
  if (onlyMinutes) return Number.parseInt(onlyMinutes[1], 10) * 60;
  return 0;
}

function mtvQqSongFromVkeys(song) {
  if (!song || typeof song !== "object") return null;
  const mid = mtvText(song.mid);
  const title = mtvText(song.song) || mtvText(song.name);
  if (!mid || !title) return null;
  let artist = mtvText(song.singer);
  const singers = mtvArray(song.singer_list);
  if (singers.length) {
    const names = singers
      .map((entry) => mtvText(entry && entry.name))
      .filter(Boolean)
      .join("/");
    if (names) artist = names;
  }
  const prefix = mtvText(song.pay) === "免费" ? "M800" : "M500";
  const duration = mtvQqParseInterval(song.interval);
  const result = { id: `${mid}#${prefix}`, title };
  if (artist) result.artist = artist;
  const album = mtvText(song.album);
  if (album) result.album = album;
  const artwork = mtvText(song.cover);
  if (artwork) result.artwork = artwork;
  if (duration > 0) result.duration = duration;
  result.extra = { platform: "qq", mid, prefix };
  return result;
}

async function mtvQqVkeysSearch(keyword, limit, page) {
  const query = mtvQuery({ word: keyword, num: String(limit), page: String(Math.max(1, mtvInt(page, 1))) });
  const root = await mtvGetJsonSafe(`https://api.vkeys.cn/v2/music/tencent${query}`, { "User-Agent": MTV_QQ_UA });
  if (!root || mtvInt(root.code, -1) !== 200) return [];
  return mtvArray(root.data).map(mtvQqSongFromVkeys).filter(Boolean);
}

export async function qqSearch(keyword, page = 1, kind = "music") {
  if (String(kind || "music") !== "music") return { items: [], hasMore: false };
  const query = mtvText(keyword);
  if (!query) return { items: [], hasMore: false };
  const limit = 20;
  const cookie = mtvConfig().qqCookie;
  let items = [];
  try {
    items = await mtvQqOfficialSearch(query, limit, page, cookie);
  } catch (_) {
    items = [];
  }
  if (items.length === 0) {
    try {
      items = await mtvQqVkeysSearch(query, limit, page);
    } catch (_) {
      items = [];
    }
  }
  return { items, hasMore: items.length >= limit };
}

function mtvQqParseId(item) {
  const raw = mtvText(item && item.id);
  const hash = raw.indexOf("#");
  const mid = hash >= 0 ? raw.slice(0, hash) : raw;
  const extra = (item && item.extra) || {};
  let prefix = hash >= 0 ? raw.slice(hash + 1) : mtvText(extra.prefix);
  if (!prefix) prefix = "M500";
  return { mid, prefix };
}

async function mtvQqVkey(mid, prefix, cookie) {
  const qimei = await mtvQqEnsureQimei36();
  const ext = prefix === "F000" ? "flac" : prefix === "A000" ? "ape" : prefix === "O600" ? "ogg" : "mp3";
  const filename = `${prefix}${mid}.${ext}`;
  const param = {
    guid: MTV_QQ_GUID,
    songmid: [mid],
    songtype: [0],
    uin: "0",
    loginflag: 1,
    platform: "20",
    filename: [filename],
  };
  const moduleKey = `${MTV_QQ_MOD_VKEY}.${MTV_QQ_METH_VKEY}`;
  const body = JSON.stringify({
    comm: JSON.parse(await mtvQqComm(qimei, "19")),
    [moduleKey]: {
      module: MTV_QQ_MOD_VKEY,
      method: MTV_QQ_METH_VKEY,
      param,
    },
  });
  const root = await mtvPostJsonSafe(MTV_QQ_API, body, mtvQqHeaders(cookie));
  if (!root) return "";
  const module = mtvObject(root[moduleKey]);
  const data = module ? mtvObject(module.data) : null;
  if (!data) return "";
  const sips = mtvArray(data.sip);
  const sip = sips.length ? mtvText(sips[0]) : "";
  const infos = mtvArray(data.midurlinfo);
  let purl = "";
  for (const entry of infos) {
    const info = mtvObject(entry);
    if (!info) continue;
    purl = mtvText(info.purl);
    if (purl) break;
  }
  if (!purl || !sip) return "";
  return /^https?:\/\//i.test(purl) ? purl : `${sip}${purl}`;
}

function mtvQqTiersForQuality(quality) {
  if (quality === "super") return ["F000", "A000", "M800", "O600", "M500"];
  if (quality === "high") return ["M800", "O600", "M500"];
  if (quality === "low") return ["M500", "M800"];
  return ["M500", "M800", "O600"];
}

export async function qqMedia(item, quality) {
  const requested = mtvNormalizeQuality(quality);
  const { mid, prefix } = mtvQqParseId(item);
  if (!mid) throw new Error("qq: missing song mid");
  const cookie = mtvConfig().qqCookie;
  const order = [];
  const seen = new Set();
  const add = (tier) => {
    if (!tier) return;
    if (!/^(F000|A000|M800|O600|M500)$/.test(tier)) return;
    if (seen.has(tier)) return;
    seen.add(tier);
    order.push(tier);
  };
  if (requested === "high" || requested === "super") add(prefix);
  for (const tier of mtvQqTiersForQuality(requested)) add(tier);
  if (prefix) add(prefix);

  for (const tier of order) {
    try {
      const link = await mtvQqVkey(mid, tier, cookie);
      if (link) {
        return {
          url: link,
          headers: { "User-Agent": MTV_QQ_UA, Referer: "https://y.qq.com/" },
        };
      }
    } catch (_) {
      // try the next tier
    }
  }

  const word = `${mtvText(item && item.title)} ${mtvText(item && item.artist)}`.trim();
  const thirdparty = await mtvThirdpartyQq(mid, word);
  if (thirdparty) return { url: thirdparty.url, headers: thirdparty.headers };
  throw new Error(`qq: no playable URL for ${mid}`);
}

export async function qqLyric(item) {
  const { mid } = mtvQqParseId(item);
  if (!mid) return null;
  const query = mtvQuery({
    songmid: mid,
    format: "json",
    g_tk: "5381",
    loginUin: "0",
    hostUin: "0",
    inCharset: "utf8",
    outCharset: "utf-8",
    notice: "0",
    platform: "yqq",
    needNewCode: "0",
  });
  const root = await mtvGetJsonSafe(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg${query}`, {
    "User-Agent": MTV_QQ_UA,
    Referer: "https://y.qq.com/portal/player.html",
  });
  if (!root || mtvInt(root.retcode, -1) !== 0) return null;
  const decode = (value) => {
    const text = mtvText(value);
    if (!text) return "";
    try {
      return mtvBytesUtf8(mtvBase64Bytes(text)).replace(/^\uFEFF/, "");
    } catch (_) {
      return text.replace(/&#10;/g, "\n");
    }
  };
  const rawLrc = decode(root.lyric);
  if (!rawLrc) return null;
  const translation = decode(root.trans);
  const lyric = { rawLrc };
  if (translation) lyric.translation = translation;
  return lyric;
}

export const qqAdapter = {
  id: "qq",
  name: "QQ音乐",
  search: qqSearch,
  media: qqMedia,
  lyric: qqLyric,
};
