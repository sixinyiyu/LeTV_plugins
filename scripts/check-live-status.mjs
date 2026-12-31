import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const reportPath = path.join(ROOT, "reports/live-status.json");

function fail(message) {
  console.log(`::error::${message}`);
  process.exitCode = 1;
}

function warn(message) {
  console.log(`::warning::${message}`);
}

let report;
try {
  report = JSON.parse(readFileSync(reportPath, "utf8"));
} catch (error) {
  fail(`直播源状态报告读取失败：${error instanceof Error ? error.message : String(error)}`);
  process.exit();
}

const sources = Array.isArray(report?.sources) ? report.sources : [];
const fetchFailed = sources.filter((source) => source.status === "fetch_failed");

if (sources.length === 0) {
  fail("直播源状态报告中没有源");
} else if (fetchFailed.length > 0) {
  let hardFailure = false;
  for (const source of fetchFailed) {
    const target = typeof source.file === "string" && source.file ? path.join(ROOT, source.file) : null;
    const hasFallback = source.fallback === "old_file" || (source.fallback == null && target !== null && existsSync(target));
    const message = `直播源 ${source.id || source.name || "?"} 拉取失败：${source.error || "unknown error"}`;
    if (hasFallback) {
      warn(`${message}；已保留旧文件并继续发布，其他直播源不受影响`);
    } else {
      hardFailure = true;
      fail(`${message}；且没有可用的旧文件`);
    }
  }
  if (!hardFailure) console.log(`直播源上游检查完成，共 ${sources.length} 个源，其中 ${fetchFailed.length} 个暂时不可用（已使用旧文件）。`);
} else {
  console.log(`直播源上游检查通过，共 ${sources.length} 个源。`);
}
