// LeTV music plugin factories: wrap one platform adapter, or aggregate the six platforms.
import { mtvArray, mtvConfig, mtvNormalizeQuality, mtvObject, mtvText } from "./shared/base.mjs";

function mtvNormalizePage(page) {
  const value = Number(page);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 1;
}

function mtvSingleSearchResult(result) {
  const page = mtvObject(result);
  if (!page) return { items: [], hasMore: false };
  return { items: mtvArray(page.items), hasMore: Boolean(page.hasMore) };
}

export function mtvCreateSinglePlugin(adapter) {
  const plugin = {
    async search(keyword, page, kind) {
      return mtvSingleSearchResult(
        await adapter.search(mtvText(keyword), mtvNormalizePage(page), kind || "music", mtvConfig()),
      );
    },
    async getMediaSource(item, quality) {
      return await adapter.media(item, mtvNormalizeQuality(quality), mtvConfig());
    },
    async getLyric(item) {
      if (typeof adapter.lyric !== "function") return null;
      try {
        return await adapter.lyric(item, mtvConfig());
      } catch (_) {
        return null;
      }
    },
  };
  // Optional capabilities are exposed only when the platform implements them, so the host sees
  // exactly the actions this source can serve.
  if (typeof adapter.validate === "function") {
    plugin.validate = async () => await adapter.validate(mtvConfig());
  }
  if (typeof adapter.album === "function") {
    plugin.getAlbumInfo = async (item) => mtvSingleSearchResult(await adapter.album(item, mtvConfig()));
  }
  if (typeof adapter.artistWorks === "function") {
    plugin.getArtistWorks = async (item, page) =>
      mtvSingleSearchResult(await adapter.artistWorks(item, mtvNormalizePage(page), mtvConfig()));
  }
  if (typeof adapter.topLists === "function") {
    plugin.getTopLists = async () => mtvArray(await adapter.topLists(mtvConfig()));
  }
  if (typeof adapter.topListDetail === "function") {
    plugin.getTopListDetail = async (item) => mtvSingleSearchResult(await adapter.topListDetail(item, mtvConfig()));
  }
  return plugin;
}

const MTV_AGGREGATE_ORDER = ["tx", "wy", "kg", "kw", "mg", "qs"];

function mtvAggregatePlatforms(adapters, source) {
  const selected = mtvText(source).toLowerCase();
  if (selected && selected !== "all" && adapters[selected]) return [selected];
  return MTV_AGGREGATE_ORDER.filter((code) => adapters[code]);
}

function mtvAggregateSplitId(item, adapters) {
  const extra = (item && item.extra) || {};
  const rawId = mtvText(item && item.id);
  const separator = rawId.indexOf("|");
  let code = separator > 0 ? rawId.slice(0, separator) : "";
  if (!adapters[code]) {
    const fromExtra = mtvText(extra.platform).toLowerCase();
    code = adapters[fromExtra] ? fromExtra : "";
  }
  if (!adapters[code]) return { code: "", item };
  const nativeId = separator > 0 && rawId.startsWith(`${code}|`) ? rawId.slice(separator + 1) : rawId;
  const nextItem = { ...item, id: nativeId };
  if (extra && typeof extra === "object") {
    const nextExtra = { ...extra };
    delete nextExtra.platform;
    nextItem.extra = nextExtra;
  }
  return { code, item: nextItem };
}

export function mtvCreateAggregatePlugin(adapters) {
  return {
    async search(keyword, page, kind) {
      const config = mtvConfig();
      const codes = mtvAggregatePlatforms(adapters, config.source);
      const pageNumber = mtvNormalizePage(page);
      const query = mtvText(keyword);
      let failed = 0;
      let firstError = null;
      const groups = await Promise.all(
        codes.map(async (code) => {
          try {
            const result = await adapters[code].search(query, pageNumber, kind || "music", config);
            const normalized = mtvSingleSearchResult(result);
            return normalized.items.map((item) => {
              const sourceItem = { ...item, id: `${code}|${mtvText(item && item.id)}` };
              const extra = item && item.extra && typeof item.extra === "object" ? item.extra : {};
              sourceItem.extra = { ...extra, platform: code };
              return sourceItem;
            });
          } catch (error) {
            failed += 1;
            if (!firstError) firstError = error;
            return [];
          }
        }),
      );
      if (failed === codes.length && codes.length > 0) {
        throw firstError || new Error("all music sources failed");
      }
      const items = [];
      for (const group of groups) items.push(...group);
      return { items, hasMore: items.length >= 20 };
    },
    async getMediaSource(item, quality) {
      const { code, item: nativeItem } = mtvAggregateSplitId(item, adapters);
      const adapter = adapters[code];
      if (!adapter) throw new Error("aggregate: unknown source for item");
      return await adapter.media(nativeItem, mtvNormalizeQuality(quality), mtvConfig());
    },
    async getLyric(item) {
      const { code, item: nativeItem } = mtvAggregateSplitId(item, adapters);
      const adapter = adapters[code];
      if (!adapter || typeof adapter.lyric !== "function") return null;
      try {
        return await adapter.lyric(nativeItem, mtvConfig());
      } catch (_) {
        return null;
      }
    },
  };
}
