// Job tổng hợp hằng ngày (Cron Trigger) — cũng chạy được bằng tay qua POST /api/admin/run.
//
//   1. Lấy sản phẩm bán chạy từ Shopee Affiliate API theo danh sách từ khóa (config.js)
//      → nếu lỗi: giữ dữ liệu lần trước; không có key: chỉ dùng sản phẩm nhập tay
//   2. Tự sinh link affiliate cho sản phẩm còn thiếu (link shopee.vn thường → s.shopee.vn)
//   3. Tìm ảnh cho sản phẩm nhập tay chưa có ảnh (cần key; thêm cron mỗi giờ ở images.js)
//   4. Ghép với chỉnh tay của chủ trang → ghi catalog + ảnh chụp theo ngày vào KV

import { assemble, catalogSize, emptyOverrides, emptySources } from "./catalog.js";
import { SUBREQUEST_BUDGET, getQueries } from "./config.js";
import { backfillImages, emptyImageCache, imageRunSummary, imagesPerRun } from "./images.js";
import { autoLink, linkTargets, pruneCache } from "./links.js";
import { collectShopee, hasShopeeCreds } from "./shopee.js";
import { HISTORY_TTL_SECONDS, KEYS, getJSON, intEnv, putJSON, vnDate } from "./util.js";

export async function runJob(env, { trigger = "cron", fetchImpl = fetch, now = Date.now() } = {}) {
  const t0 = Date.now();
  const kv = env.DATA;
  const notes = [];
  const errors = [];

  const [storedOverrides, linkCache, prevSources, storedImages] = await Promise.all([
    getJSON(kv, KEYS.overrides, null),
    getJSON(kv, KEYS.linkCache, {}),
    getJSON(kv, KEYS.sources, null),
    getJSON(kv, KEYS.imageCache, null),
  ]);
  const imageCache = { ...emptyImageCache(), ...(storedImages || {}) };
  const imagesBefore = JSON.stringify(imageCache);
  const overrides = { ...emptyOverrides(), ...(storedOverrides || {}) };
  const cacheBefore = JSON.stringify(linkCache);

  // 1. Thu thập
  const creds = hasShopeeCreds(env);
  let sources = null;
  let fresh = false;
  let requests = 0;
  if (creds) {
    const { queries, error } = getQueries(env);
    if (error) errors.push(error);
    const perQuery = intEnv(env.PER_QUERY, 10, 1, 25);
    const res = await collectShopee(env, queries, { perQuery, fetchImpl });
    requests += res.requests;
    errors.push(...res.errors);
    if (res.items.length) {
      sources = { source: "shopee-api", fetchedAt: new Date(now).toISOString(), items: res.items };
      fresh = true;
    }
  } else {
    notes.push("Chưa cấu hình SHOPEE_APP_ID / SHOPEE_SECRET — chỉ dùng sản phẩm nhập tay.");
  }
  if (!sources) {
    if (creds && prevSources?.source === "shopee-api" && prevSources.items?.length) {
      sources = prevSources;
      notes.push(`Không lấy được dữ liệu mới — giữ dữ liệu lần trước (${prevSources.fetchedAt}).`);
    } else {
      sources = emptySources();
      fresh = true;
    }
  }

  // 2. Gắn link tự động
  const targets = linkTargets(overrides, sources.items);
  let linkStats = { added: 0, failed: 0, pending: 0, errors: [] };
  if (creds) {
    const budget = Math.min(intEnv(env.MAX_SHORTLINKS_PER_RUN, 10, 0, 40), Math.max(0, SUBREQUEST_BUDGET - requests));
    linkStats = await autoLink(env, targets, linkCache, { budget, manualLinks: overrides.links, fetchImpl });
    errors.push(...linkStats.errors);
    if (linkStats.pending) notes.push(`Còn ${linkStats.pending} link chờ sinh ở lần chạy sau (giới hạn mỗi lần chạy).`);
  }
  pruneCache(linkCache, targets);

  // 3. Ảnh cho sản phẩm nhập tay — dùng phần ngân sách request còn lại
  let imageStats = { added: 0, requests: 0 };
  if (creds) {
    const used = requests + linkStats.added + linkStats.failed;
    const budget = Math.min(imagesPerRun(env), Math.max(0, SUBREQUEST_BUDGET - used));
    imageStats = await backfillImages(env, overrides, imageCache, { budget, fetchImpl, now });
    errors.push(...imageStats.errors);
    if (imageStats.requests) imageCache.lastRun = imageRunSummary(imageStats, now);
    if (imageStats.pending) notes.push(`Còn ${imageStats.pending} sản phẩm chờ tìm ảnh — job ảnh chạy mỗi giờ.`);
  }

  // 4. Ghép + lưu
  const catalog = assemble({ sources, overrides, linkCache, imageCache, size: catalogSize(env), now });
  const status = {
    trigger,
    startedAt: new Date(t0).toISOString(),
    durationMs: Date.now() - t0,
    ok: errors.length === 0,
    source: sources.source,
    fresh,
    counts: {
      fetched: fresh ? sources.items.length : 0,
      catalog: catalog.products.length,
      withLink: catalog.meta.linked,
      linksGenerated: linkStats.added,
      imagesFound: imageStats.added,
      requests: requests + linkStats.added + linkStats.failed + imageStats.requests,
    },
    notes,
    errors: errors.slice(0, 20),
  };

  const day = vnDate(now).iso;
  const writes = [
    putJSON(kv, KEYS.catalog, catalog),
    putJSON(kv, KEYS.history(day), catalog, { expirationTtl: HISTORY_TTL_SECONDS }),
    putJSON(kv, KEYS.lastRun, status),
  ];
  if (fresh) writes.push(putJSON(kv, KEYS.sources, sources));
  if (JSON.stringify(linkCache) !== cacheBefore) writes.push(putJSON(kv, KEYS.linkCache, linkCache));
  if (JSON.stringify(imageCache) !== imagesBefore) writes.push(putJSON(kv, KEYS.imageCache, imageCache));
  await Promise.all(writes);
  return status;
}
