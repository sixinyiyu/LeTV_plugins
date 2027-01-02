// Optional third-party fallbacks used only after the platform's own endpoints fail.
// These mirror the fallback tiers documented by LenoMusicSources, with real-link probes.
import { mtvFirstHttpUrl, mtvInt, mtvObject, mtvText } from "./base.mjs";
import { mtvExtFromUrl, mtvParseSizeText, mtvProbeLink, mtvRedirectTarget } from "./audio.mjs";
import { mtvGetJsonSafe, mtvGetResponse, mtvPostJsonSafe, mtvResponseText } from "./net.mjs";

const MTV_THIRDPARTY_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
// Third-party mirrors are optional and can be slow or offline. Keep each attempt short and race
// independent mirrors so a dead host cannot exhaust the caller's media-preflight timeout.
const MTV_THIRDPARTY_TIMEOUT_MS = 3500;

async function mtvFirstResult(tasks) {
  if (!tasks.length) return null;
  return await new Promise((resolve) => {
    let pending = tasks.length;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      if (value) {
        settled = true;
        resolve(value);
        return;
      }
      pending -= 1;
      if (pending === 0) {
        settled = true;
        resolve(null);
      }
    };
    for (const task of tasks) {
      Promise.resolve()
        .then(task)
        .then(finish, () => finish(null));
    }
  });
}

async function mtvAcceptProbed(url, headers = {}, options = {}) {
  const target = mtvFirstHttpUrl(url);
  if (!target) return null;
  const probe = await mtvProbeLink(target, headers, { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS, ...options });
  if (!probe.ok) return null;
  return { url: target, headers, ext: probe.ext || mtvExtFromUrl(target), total: probe.total > 0 ? probe.total : 0 };
}

export async function mtvThirdpartyNetease(songId) {
  const id = mtvText(songId);
  if (!id) return null;
  return await mtvFirstResult([
    async () => {
      const jfjt = await mtvPostJsonSafe(
        "https://dm.jfjt.cc/Song_V1",
        `url=${encodeURIComponent(id)}&level=jymaster&type=json`,
        {
          Referer: "https://dm.jfjt.cc/",
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": MTV_THIRDPARTY_UA,
        },
        { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
      );
      const jfjtData = jfjt && mtvObject(jfjt.data);
      if (!jfjt || mtvInt(jfjt.status, -1) !== 200 || !jfjtData) return null;
      return await mtvAcceptProbed(jfjtData.url, { "User-Agent": MTV_THIRDPARTY_UA });
    },
    async () => {
      const haitang = await mtvGetJsonSafe(
        `https://musicapi.haitangw.net/music/wy.php?id=${encodeURIComponent(id)}&level=jymaster&type=json`,
        { "User-Agent": MTV_THIRDPARTY_UA },
        { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
      );
      const haitangData = haitang && mtvObject(haitang.data);
      if (!haitangData) return null;
      return await mtvAcceptProbed(haitangData.url, { "User-Agent": MTV_THIRDPARTY_UA });
    },
  ]);
}

export async function mtvThirdpartyQq(mid, word) {
  const songMid = mtvText(mid);
  if (!songMid) return null;
  const query = mtvText(word);
  return await mtvFirstResult([
    async () => {
      const direct = await mtvGetJsonSafe(
        `http://music.xn--q35am7h.site/?api=get_song_with_source&id=${encodeURIComponent(songMid)}&source=${encodeURIComponent("QQ音乐")}`,
        { "User-Agent": MTV_THIRDPARTY_UA },
        { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
      );
      const list = direct && Array.isArray(direct.data) ? direct.data : [];
      const preferred = list.find((entry) => mtvText(entry && entry.type).toLowerCase() === "flac") || list[0];
      if (!preferred || !mtvText(preferred.url)) return null;
      return await mtvAcceptProbed(preferred.url, { "User-Agent": MTV_THIRDPARTY_UA, Referer: "https://y.qq.com/" });
    },
    async () => {
      if (!query) return null;
      const chosen = await mtvGetJsonSafe(
        `https://api.vkeys.cn/v2/music/tencent?word=${encodeURIComponent(query)}&choose=1&quality=10`,
        { "User-Agent": MTV_THIRDPARTY_UA },
        { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
      );
      const chosenData = chosen && mtvInt(chosen.code, -1) === 200 ? mtvObject(chosen.data) : null;
      if (!chosenData) return null;
      if (mtvText(chosenData.mid) !== songMid) return null;
      if (mtvText(chosenData.quality) === "音乐试听") return null;
      return await mtvAcceptProbed(chosenData.url, { "User-Agent": MTV_THIRDPARTY_UA, Referer: "https://y.qq.com/" });
    },
  ]);
}

export async function mtvThirdpartyKugou(hash) {
  const songHash = mtvText(hash);
  if (!songHash) return null;
  const baka = (br) => async () => {
    const url =
      `https://api.baka.plus/meting/?server=kugou&type=url&id=${encodeURIComponent(songHash)}&br=${encodeURIComponent(br)}`;
    const target = await mtvRedirectTarget(url, { "User-Agent": MTV_THIRDPARTY_UA }, { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS });
    if (!target) return null;
    return await mtvAcceptProbed(target, { "User-Agent": MTV_THIRDPARTY_UA });
  };
  const hyw = async () => {
    const response = await mtvGetResponse(
      `http://103.79.184.97/api/music/url?source=kg&songId=${encodeURIComponent(songHash)}&quality=flac&key=6C1F-53W0-GRKI-EVFG`,
      { "User-Agent": MTV_THIRDPARTY_UA },
      { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
    );
    if (!response || response.status < 200 || response.status >= 300) return null;
    const parsed = JSON.parse(mtvResponseText(response));
    const data = parsed && mtvObject(parsed.data);
    if (!parsed || mtvInt(parsed.code, -1) !== 200 || !data) return null;
    const accepted = await mtvAcceptProbed(data.url, { "User-Agent": MTV_THIRDPARTY_UA });
    if (accepted && !accepted.total && data.size) accepted.total = mtvParseSizeText(data.size);
    return accepted;
  };
  return await mtvFirstResult([baka("2000"), baka("999000"), hyw]);
}

export async function mtvThirdpartyKuwo(songId) {
  const id = mtvText(songId);
  if (!id) return null;
  const endpoints = [
    `http://music.nxinxz.com/kw.php?id=${encodeURIComponent(id)}&level=lossless&type=json`,
    `https://musicapi.haitangw.net/music/kw.php?id=${encodeURIComponent(id)}&level=lossless&type=json`,
  ];
  return await mtvFirstResult(
    endpoints.map((endpoint) => async () => {
      const parsed = await mtvGetJsonSafe(
        endpoint,
        { "User-Agent": MTV_THIRDPARTY_UA },
        { timeoutMs: MTV_THIRDPARTY_TIMEOUT_MS },
      );
      const data = parsed && mtvObject(parsed.data);
      if (!data) return null;
      return await mtvAcceptProbed(data.url, { "User-Agent": MTV_THIRDPARTY_UA });
    }),
  );
}
