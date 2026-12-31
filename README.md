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
│  ├─ live-sync.json          # 直播探测参数
│  ├─ music-sources.json      # MusicFree 插件订阅列表
│  └─ tvbox-sources.json      # TVBox 订阅列表（6 个上游）
├─ scripts/
│  ├─ validate.mjs            # 静态校验入口
│  ├─ sync-curated.mjs        # 刷新 Le优选内 AcFun 的签名播放地址
│  ├─ sync-live.mjs           # 直播源抓取、探测与筛选
│  ├─ sync-music.mjs          # 拉取 MusicFree 订阅并转换为 LeTV 音乐插件
│  ├─ sync-tvbox.mjs          # TVBox 配置抓取与规范化
│  ├─ build-aggregates.mjs    # 根据 config 与 index.json 重新生成聚合文件
│  └─ lib/
│     ├─ playlist.mjs         # M3U / IPTV txt 解析与序列化
│     ├─ probe.mjs            # 直播线路探测
│     ├─ musicfree.mjs        # MusicFree 插件元数据解析与 LeTV 适配转换
│     └─ tvbox.mjs            # TVBox JSONC 解析与统计
├─ index.json                 # LeTV 插件仓库入口（tvPluginIndex: 2）
├─ live.json                  # 聚合直播源（desc + items[name/url/sha256]）
├─ music.json                 # 聚合音乐源（desc + items[name/url/sha256]）
├─ tvbox.json                 # 聚合 TVBox 配置（desc + items[name/url/sha256]）
├─ plugins/
│  └─ music/                  # 音乐源插件（含自动转换的 mf-*.js）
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
   └─ anbola-public.m3u       # 直播源（M3U）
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

- `CI`：push / pull_request / 手动触发时运行 `node scripts/validate.mjs`，校验聚合摘要、占位条目和本地/私网地址等静态问题。
- `资源定时同步`：每 4 小时定时运行一次；直播源相关配置或脚本变更推送到 `main` 时也会触发直播源探测与过滤；也支持 `workflow_dispatch` 分别选择 `live`、`music`、`tvbox`、`curated` 任务。
  - `curated`：按 `config/curated-sources.json` 刷新 Le优选条目中的 AcFun 播放地址（如《关口知宏之中国铁道大纪行》），校验 m3u8 可访问后写回 `curated/movie.json`。
  - `live`：抓取上游直播源，过滤“更新时间”等非频道占位条目，并发探测播放地址，失败线路不写入输出文件，并更新 `live.json`。
  - `live-check`：读取 `live` 产出的状态报告，检查配置的直播源上游是否拉取失败（如 404）；失败时在 Actions 中标注错误并让该任务失败，不阻断其他成功资源发布。
  - `tvbox`：抓取 `config/tvbox-sources.json` 中的上游配置，规范化后写入 `sources/*.json`，并更新 `tvbox.json`。
  - `music`：抓取 `config/music-sources.json` 中的 MusicFree 订阅索引，下载并校验上游插件，转换为自包含的 LeTV 音乐插件写入 `plugins/music/mf-*.js`，同时更新 `index.json` 和 `music.json`；超过 500 KB 的源码会压缩内嵌以符合客户端的 512 KB 插件下载限制。
  - 任一资源任务成功且产出文件有变化时，由 `publish` 任务提交对应资源；单个任务失败不会阻止其他成功任务发布。

## 约定

- `index.json` 只列出能力插件，其中 `url` 使用相对路径。
- Le优选、TVBox 等数据文件不放入 `index.json`，各自通过对应入口订阅。
- 每一类资源独立一个文件；直播源不做跨文件合并，LeTV 客户端会在同一文件内按 `group + 频道名` 合并多线路。
- `plugins/music/mf-*.js` 是 `sync-music.mjs` 根据 MusicFree 订阅自动生成的插件，不应手工修改。
