import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const reportPath = path.join(ROOT, "reports/live-status.json");

function fail(message) {
  console.log(`::error::${message}`);
  process.exitCode = 1;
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
  for (const source of fetchFailed) {
    fail(`直播源 ${source.id || source.name || "?"} 拉取失败：${source.error || "unknown error"}`);
  }
} else {
  console.log(`直播源上游检查通过，共 ${sources.length} 个源。`);
}
