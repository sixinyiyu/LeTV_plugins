# LeTV_plugins

LeTV 插件与优选资源集仓库。当前按类别分别存放文件，暂不做聚合 JSON。

## 目录

```text
.
├─ .github/workflows/
│  ├─ ci.yml                  # 静态校验
│  └─ sync.yml                # 定时巡检与筛选（支持 workflow_dispatch 选择任务）
├─ config/
│  ├─ curated-sources.json    # Le优选定时刷新的播放源配置
│  ├─ live-sources.json       # 直播源上游列表
│  ├─ live-sync.json          # 直播探测参数与聚合优选配置
│  ├─ music-sources.json      # MusicFree 插件订阅列表
│  └─ tvbox-sources.json      # TVBox 订阅列表（6 个上游）
├─ scripts/
│  ├─ validate.mjs            # 静态校验入口
│  ├─ sync-curated.mjs        # 刷新 Le优选内 AcFun 的签名播放地址
│  ├─ sync-live.mjs           # 直播源抓取、探测、筛选与多线优选聚合
│  ├─ sync-music.mjs          # 拉取非主流 MusicFree 订阅并转换为 LeTV 音乐插件
│  ├─ build-music-plugins.mjs # 构建自维护音乐插件（支持 --check 校验产物）
│  ├─ sync-tvbox.mjs          # TVBox 配置抓取与规范化
│  ├─ build-aggregates.mjs    # 根据 config 与 index.json 重新生成聚合文件
│  └─ lib/
│     ├─ playlist.mjs         # M3U / IPTV txt 解析与序列化
│     ├─ probe.mjs            # 直播线路探测（记录延迟）
│     ├─ live-merge.mjs       # 直播频道归一化、去重与延迟排序
│     ├─ musicfree.mjs        # MusicFree 插件元数据解析与 LeTV 适配转换
│     ├─ music-plugins.mjs    # 自维护音乐插件源码打包（shared + platforms）
│     ├─ music-quality-worker.mjs # 音乐源质量评测隔离执行器
│     └─ tvbox.mjs            # TVBox JSONC 解析与统计
├─ index.json                 # LeTV 插件仓库入口（tvPluginIndex: 2）
├─ live.json                  # 聚合直播源（desc + items[name/url/sha256]）
├─ music.json                 # 聚合音乐源（desc + items[name/url/sha256]）
├─ tvbox.json                 # 聚合 TVBox 配置（desc + items[name/url/sha256]）
├─ music-src/                 # 自维护音乐源适配器源码
│  ├─ shared/                 # 公共网络、加密、音频探测与第三方备用解析
│  ├─ platforms/              # QQ/网易云/酷狗/酷我/咪咕/汽水 六个平台适配器
│  └─ plugin.mjs              # 单源与聚合插件工厂
├─ plugins/
│  └─ music/                  # 音乐源插件（自维护 mf-*.js + lx-merged.js，及上游同步的 mf-bilibili.js）
├─ curated/
│  └─ movie.json              # 电影优选资源集（letv.curated/v1）
├─ sources/
│  ├─ szyyds-x.json           # TVBox 配置
│  ├─ ztha-gyck.json          # TVBox 多仓配置
│  ├─ lightconer-merged.json  # TVBox 配置
│  ├─ qist-jsm.json           # TVBox 配置
│  ├─ anbola-clean.json       # TVBox 配置
│  └─ hebijunge-video-recommended.json # TVBox 配置
└─ live/
   ├─ zbds-iptv4.m3u          # 直播源（M3U）
   ├─ guovin-result.m3u       # 直播源（M3U）
   ├─ iyouhun-zb.txt          # 直播源（IPTV txt）
   ├─ anbola-main.m3u         # 直播源（M3U）
   ├─ anbola-public.m3u       # 直播源（M3U）
   └─ merged.m3u              # 多线优选（跨源去重，每频道最多 5 条延迟最低线路，自动生成）
```

## 订阅地址

推送后可使用以下地址：

- 插件仓库：
  `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/index.json`
- 电影优选资源集：
  `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/curated/movie.json`
- 聚合订阅：
  - 聚合直播源：
    `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live.json`
  - 聚合音乐源：
    `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/music.json`
  - 聚合 TVBox 配置：
    `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/tvbox.json`

  聚合文件统一格式：

  ```json
  {
    "desc": "聚合音乐源： A / B / C",
    "items": [
      {
        "name": "A",
        "url": "plugins/music/a.js",
        "digest": "sha256:..."
      }
    ]
  }
  ```

  `url` 相对聚合文件地址解析，`digest` 为对应文件内容的 SHA-256；客户端导入时按 `name` 保存源名称并校验摘要。

- 直播源（在 LeTV 的直播源设置中选择「直播源（M3U / IPTV）」插件并填写地址）：
  - 多线优选（推荐）：`https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/merged.m3u`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/zbds-iptv4.m3u`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/guovin-result.m3u`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/iyouhun-zb.txt`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/anbola-main.m3u`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/live/anbola-public.m3u`
- TVBox 配置（在 LeTV 的 TVBox 导入中填写地址）：
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/szyyds-x.json`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/ztha-gyck.json`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/lightconer-merged.json`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/qist-jsm.json`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/anbola-clean.json`
  - `https://gh-proxy.com/https://raw.githubusercontent.com/sixinyiyu/LeTV_plugins/main/sources/hebijunge-video-recommended.json`

## GitHub Actions

- `CI`：push / pull_request / 手动触发时生成音乐插件校验（`node scripts/build-music-plugins.mjs --check`），再运行 `node scripts/validate.mjs`，校验聚合摘要、占位条目和本地/私网地址等静态问题。
- `资源定时同步`：每 4 小时定时运行一次；直播源相关配置或脚本变更推送到 `main` 时也会触发直播源探测与过滤；也支持 `workflow_dispatch` 分别选择 `live`、`music`、`tvbox`、`curated` 任务。
  - `curated`：按 `config/curated-sources.json` 刷新 Le优选条目中的可配置播放地址，校验 m3u8 可访问后写回 `curated/movie.json`；未配置源时跳过。
  - `live`：抓取上游直播源，过滤“更新时间”等非频道占位条目，跨源去重后并发探测播放地址（记录延迟），失败线路不写入每源输出文件；随后按频道名归一化合并所有源的可用线路，每个频道保留延迟最低的最多 `maxLinesPerChannel`（默认 5）条，写入 `live/merged.m3u`，并更新 `live.json`。某个源拉取/刷新失败时沿用该源旧文件作为聚合的兜底线路。
  - `live-check`：读取 `live` 产出的状态报告，检查配置的直播源上游是否拉取失败（如 404 / 502）。上游拉取失败但已保留旧文件时在 Actions 中输出 warning 并继续通过，不阻断其他成功资源发布；只有没有可用旧文件时才标记 error 并让任务失败。`sync-live.mjs` 拉取上游默认重试 3 次（`fetchRetries`）。
  - `tvbox`：抓取 `config/tvbox-sources.json` 中的上游配置，规范化后写入 `sources/*.json`，并更新 `tvbox.json`。
  - `music`：先由 `build-music-plugins.mjs` 从 `music-src/` 构建 QQ/网易云/酷狗/酷我/咪咕/汽水及六源合一插件，再抓取 `config/music-sources.json` 中未被 `excludePlatforms` 排除的 MusicFree 订阅（如 B站）并转换为自包含的 LeTV 音乐插件，最后更新 `index.json` 与 `music.json`；超过 500 KB 的源码会压缩内嵌以符合客户端的 512 KB 插件下载限制。
  - 任一资源任务成功且产出文件有变化时，由 `publish` 任务提交对应资源；单个任务失败不会阻止其他成功任务发布。

## 约定

- `index.json` 只列出能力插件，其中 `url` 使用相对路径。
- Le优选、TVBox 等数据文件不放入 `index.json`，各自通过对应入口订阅。
- 每一类资源独立一个文件；直播源保留每个上游的独立文件，同时额外生成 `live/merged.m3u` 作为跨源聚合优选文件（同频道线路归并到同一 `group-title + 频道名`，最多保留 5 条延迟最低线路）。
- `live/merged.m3u` 的频道名会归一化合并同一频道（如 `CCTV-13 新闻` 与 `CCTV13`、`CCTV-1` 与 `CCTV1`），`live.json` 仍只列出 `config/live-sources.json` 中的各个上游源文件。
- `plugins/music/mf-{qq,netease,kugou,kuwo,migu,qishui}.js` 与 `plugins/music/lx-merged.js` 由 `build-music-plugins.mjs` 从 `music-src/` 构建，不应手工修改；修改适配器后执行 `node scripts/build-music-plugins.mjs && node scripts/build-aggregates.mjs` 更新产物与摘要。
- 其余 `plugins/music/mf-bilibili.js` 等仍由 `sync-music.mjs` 根据 MusicFree 订阅自动生成；`config/music-sources.json` 的 `excludePlatforms` 用于避免上游覆盖自维护的六个主流平台。

## 音乐源自维护适配器

```text
music-src/
├─ shared/base.mjs        # 文本/数字/Query/Base64/Quality 等工具
├─ shared/net.mjs         # 基于全局 http 的请求封装（带超时保护）
├─ shared/crypto.mjs      # AES/MD5/RSA/网易 weapi 加密
├─ shared/audio.mjs       # 音频扩展名、Range 探测、魔数与试听大小校验
├─ shared/thirdparty.mjs  # 失败后才使用的备用解析（真实链接探测 + 并发竞速超时）
├─ plugin.mjs             # 单源插件与六源聚合插件工厂
└─ platforms/             # qq/netease/kugou/kuwo/migu/qishui 适配器
```

常用命令：

```bash
node scripts/build-music-plugins.mjs          # 构建插件产物
node scripts/build-music-plugins.mjs --check  # 校验产物是否最新
node scripts/build-aggregates.mjs             # 刷新 music.json 摘要
node scripts/music-quality.mjs                # 联网评测各音乐源搜索/准确/取链/可播
```
