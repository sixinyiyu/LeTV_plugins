import { buildConfigAggregate, buildMusicAggregate, writeAggregate } from "./lib/aggregate.mjs";

const ROOT = process.cwd();

const live = buildConfigAggregate(ROOT, "config/live-sources.json", "聚合直播源");
const music = buildMusicAggregate(ROOT);
const tvbox = buildConfigAggregate(ROOT, "config/tvbox-sources.json", "聚合 TVBox 配置");

writeAggregate(ROOT, "live.json", live);
writeAggregate(ROOT, "music.json", music);
writeAggregate(ROOT, "tvbox.json", tvbox);

console.log(
  JSON.stringify({
    live: live.items.length,
    music: music.items.length,
    tvbox: tvbox.items.length,
  }),
);
