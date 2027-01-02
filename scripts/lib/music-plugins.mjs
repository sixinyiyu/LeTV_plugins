// Builds the self-hosted music plugins from music-src/ into single-file LeTV plugins.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const SHARED_MODULES = [
  "music-src/shared/base.mjs",
  "music-src/shared/net.mjs",
  "music-src/shared/crypto.mjs",
  "music-src/shared/audio.mjs",
  "music-src/shared/thirdparty.mjs",
  "music-src/plugin.mjs",
];

const PLATFORM_MODULES = {
  qq: "music-src/platforms/qq.mjs",
  netease: "music-src/platforms/netease.mjs",
  kugou: "music-src/platforms/kugou.mjs",
  kuwo: "music-src/platforms/kuwo.mjs",
  migu: "music-src/platforms/migu.mjs",
  qishui: "music-src/platforms/qishui.mjs",
  bilibili: "music-src/platforms/bilibili.mjs",
  maoerfm: "music-src/platforms/maoerfm.mjs",
  udio: "music-src/platforms/udio.mjs",
  navidrome: "music-src/platforms/navidrome.mjs",
};

const AGGREGATE_PLATFORMS = ["qq", "netease", "kugou", "kuwo", "migu", "qishui"];

const AGGREGATE_ADAPTERS = {
  tx: "qqAdapter",
  wy: "neteaseAdapter",
  kg: "kugouAdapter",
  kw: "kuwoAdapter",
  mg: "miguAdapter",
  qs: "qishuiAdapter",
};

const OPTIONAL = (name, kind, label) => ({ name, kind, label, optional: true });

export const MUSIC_PLUGIN_TARGETS = [
  {
    file: "plugins/music/mf-qq.js",
    source: "qq",
    adapter: "qqAdapter",
    manifest: {
      id: "music-mf-qq",
      name: "QQ音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "QQ音乐自维护适配器：官方搜索/取链，带 QIMEI 注册、逐级音质回退与备用解析",
      hosts: ["*"],
      fields: [
        OPTIONAL("qqCookie", "secret", "QQ Cookie（可选）"),
        OPTIONAL("qqAuthst", "secret", "QQ 登录凭据 qm_keyst（可选）"),
        OPTIONAL("qqUin", "secret", "QQ 数字 uin（可选）"),
        OPTIONAL("qqRefreshToken", "secret", "QQ 续期 Token（可选）"),
        OPTIONAL("qqAccessToken", "secret", "QQ AccessToken（可选）"),
        OPTIONAL("qqExpiredAt", "secret", "QQ 凭据到期时间（可选）"),
      ],
    },
  },
  {
    file: "plugins/music/mf-netease.js",
    source: "netease",
    adapter: "neteaseAdapter",
    manifest: {
      id: "music-mf-netease",
      name: "网易云音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "网易云音乐自维护适配器：官方搜索/取链，带音质回退与超清备用解析",
      hosts: ["*"],
      fields: [OPTIONAL("neteaseCookie", "secret", "网易云 Cookie（可选）")],
    },
  },
  {
    file: "plugins/music/mf-kugou.js",
    source: "kugou",
    adapter: "kugouAdapter",
    manifest: {
      id: "music-mf-kugou",
      name: "酷狗音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "酷狗音乐自维护适配器：官方移动端搜索、多档 hash 回退与真实链接校验",
      hosts: ["*"],
      fields: [OPTIONAL("kugouCookie", "secret", "酷狗 Cookie（可选）")],
    },
  },
  {
    file: "plugins/music/mf-kuwo.js",
    source: "kuwo",
    adapter: "kuwoAdapter",
    manifest: {
      id: "music-mf-kuwo",
      name: "酷我音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "酷我音乐自维护适配器：官方搜索、签名取链、真实内容与时长校验",
      hosts: ["*"],
      fields: [OPTIONAL("kuwoCookie", "secret", "酷我 Cookie（可选）")],
    },
  },
  {
    file: "plugins/music/mf-migu.js",
    source: "migu",
    adapter: "miguAdapter",
    manifest: {
      id: "music-mf-migu",
      name: "咪咕音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "咪咕音乐自维护适配器：官方搜索、免登录取链与歌词",
      hosts: ["*"],
    },
  },
  {
    file: "plugins/music/mf-qishui.js",
    source: "qishui",
    adapter: "qishuiAdapter",
    manifest: {
      id: "music-mf-qishui",
      name: "汽水音乐",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "汽水音乐自维护适配器：车载搜索接口、中转取链与链接校验",
      hosts: ["*"],
    },
  },
  {
    file: "plugins/music/bilibili.js",
    source: "bilibili",
    adapter: "bilibiliAdapter",
    manifest: {
      id: "music-bilibili",
      name: "B站音乐",
      version: 2027010202,
      api: 2,
      provides: ["music"],
      description: "B站自维护适配器：搜索视频/音频、UP 主作品、合集与榜单，按音质选择音轨并携带 Referer 取链",
      hosts: ["api.bilibili.com", "search.bilibili.com", "space.bilibili.com", "s1.hdslb.com"],
    },
  },
  {
    file: "plugins/music/maoerfm.js",
    source: "maoerfm",
    adapter: "maoerfmAdapter",
    manifest: {
      id: "music-maoerfm",
      name: "猫耳FM",
      version: 2027010202,
      api: 2,
      provides: ["music"],
      description: "猫耳FM自维护适配器：搜索音频与广播剧、专辑剧集与播放",
      hosts: ["www.missevan.com"],
    },
  },
  {
    file: "plugins/music/udio.js",
    source: "udio",
    adapter: "udioAdapter",
    manifest: {
      id: "music-udio",
      name: "Udio",
      version: 2027010202,
      api: 2,
      provides: ["music"],
      description: "Udio 自维护适配器：AI 音乐搜索、榜单、歌词与播放",
      hosts: ["www.udio.com"],
    },
  },
  {
    file: "plugins/music/navidrome.js",
    source: "navidrome",
    adapter: "navidromeAdapter",
    manifest: {
      id: "music-navidrome",
      name: "Navidrome",
      version: 2027010202,
      api: 2,
      provides: ["music"],
      description: "Navidrome/Subsonic 自维护适配器：连接自建音乐服务器，支持搜索、专辑与流式播放",
      hosts: ["*"],
      fields: [
        { name: "url", kind: "url", label: "服务器地址" },
        { name: "username", kind: "text", label: "用户名" },
        { name: "password", kind: "secret", label: "密码" },
      ],
    },
  },
  {
    file: "plugins/music/lx-merged.js",
    source: "aggregate",
    manifest: {
      id: "music-lx-merged",
      name: "六源合一",
      version: 2027010201,
      api: 2,
      provides: ["music"],
      description: "聚合 QQ/网易云/酷狗/酷我/咪咕/汽水自维护适配器；每条结果保留来源并交由对应平台解析",
      hosts: ["*"],
      fields: [
        {
          name: "source",
          kind: "select",
          label: "搜索源",
          options: [
            { value: "all", label: "全部（聚合）" },
            { value: "tx", label: "QQ音乐" },
            { value: "wy", label: "网易云" },
            { value: "kg", label: "酷狗" },
            { value: "kw", label: "酷我" },
            { value: "mg", label: "咪咕" },
            { value: "qs", label: "汽水音乐" },
          ],
        },
      ],
    },
  },
];

function manifestBlock(manifest) {
  const lines = JSON.stringify(manifest, null, 2).split("\n");
  return ["// ==LeTVPlugin==", ...lines.map((line) => `// ${line}`), "// ==/LeTVPlugin=="];
}

function stripModule(source, file) {
  const withoutImports = source.replace(/^import[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "");
  const withoutExports = withoutImports.replace(/^export\s+/gm, "");
  if (/^\s*import\s/m.test(withoutImports) || /^\s*export\s/m.test(withoutExports)) {
    throw new Error(`could not strip module syntax in ${file}`);
  }
  return withoutExports.trim();
}

function readModule(root, relativePath) {
  const full = path.join(root, relativePath);
  if (!existsSync(full)) throw new Error(`music plugin source missing: ${relativePath}`);
  return stripModule(readFileSync(full, "utf8"), relativePath);
}

export function renderMusicPlugin(target, root = ROOT) {
  const isAggregate = target.source === "aggregate";
  const platformModules = isAggregate
    ? AGGREGATE_PLATFORMS.map((name) => PLATFORM_MODULES[name])
    : [PLATFORM_MODULES[target.source]];
  const modules = [...SHARED_MODULES, ...platformModules];
  const body = modules.map((relativePath) => readModule(root, relativePath)).join("\n\n");
  const footer = isAggregate
    ? `const MTV_BUILTIN_ADAPTERS = { ${Object.entries(AGGREGATE_ADAPTERS)
        .map(([code, variable]) => `${code}: ${variable}`)
        .join(", ")} };\nexport const music = mtvCreateAggregatePlugin(MTV_BUILTIN_ADAPTERS);`
    : `export const music = mtvCreateSinglePlugin(${target.adapter});`;
  return [
    ...manifestBlock(target.manifest),
    "",
    "// @generated by scripts/build-music-plugins.mjs. Do not edit by hand.",
    `// Self-hosted adapter source: ${target.source}`,
    "",
    body,
    "",
    footer,
    "",
  ].join("\n");
}

export function buildMusicPlugins(options = {}) {
  const root = options.root || ROOT;
  const outRoot = options.outRoot || root;
  const check = Boolean(options.check);
  const changed = [];
  const stale = [];
  for (const target of MUSIC_PLUGIN_TARGETS) {
    const text = renderMusicPlugin(target, root);
    const output = path.join(outRoot, target.file);
    if (check) {
      if (!existsSync(output) || readFileSync(output, "utf8") !== text) stale.push(target.file);
      continue;
    }
    mkdirSync(path.dirname(output), { recursive: true });
    const previous = existsSync(output) ? readFileSync(output, "utf8") : null;
    if (previous !== text) {
      writeFileSync(output, text, "utf8");
      changed.push(target.file);
    }
  }
  return { changed, stale };
}
