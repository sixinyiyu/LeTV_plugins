// CLI for building or checking the self-hosted music plugins.
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildMusicPlugins } from "./lib/music-plugins.mjs";

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("--")) continue;
    const key = value.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      args[key] = next;
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = buildMusicPlugins({
    check: Boolean(args.check),
    outRoot: typeof args["out-dir"] === "string" ? path.resolve(args["out-dir"]) : undefined,
  });
  if (args.check) {
    if (result.stale.length > 0) {
      console.error(`生成的音乐插件不是最新：${result.stale.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    console.log("音乐插件构建产物已是最新");
    return;
  }
  console.log(`音乐插件构建完成，更新 ${result.changed.length} 个文件`);
  for (const file of result.changed) console.log(`  ${file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
