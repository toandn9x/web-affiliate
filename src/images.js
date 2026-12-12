// Tự gắn ảnh cho sản phẩm nhập tay (file CSV của Shopee không có cột ảnh) — qua Shopee Affiliate
// Open API, nên chỉ chạy khi đã có SHOPEE_APP_ID / SHOPEE_SECRET.
//
// Ảnh tìm được lưu ở khóa KV riêng "imagecache" (giống linkcache) để job không ghi đè overrides
// mà chủ trang đang sửa trong /admin/.
//   imagecache = { found: {id: url}, miss: {id: ISO lần thử gần nhất}, pauseUntil, lastRun }
//
// Không lấy ảnh bằng cách tải trang shopee.vn hay mở link s.shopee.vn: trang sản phẩm là khung
// JavaScript có chống bot, còn mở link affiliate thì Shopee tính là click.

import { hasShopeeCreds, fetchItemImage } from "./shopee.js";
import { rebuildCatalog } from "./catalog.js";
import { KEYS, getJSON, intEnv, pool, putJSON } from "./util.js";

export const IMAGE_RETRY_MS = 7 * 24 * 3600 * 1000; // API không có ảnh → 7 ngày sau mới thử lại
export const IMAGE_PAUSE_MS = 6 * 3600 * 1000; // cả lượt đều lỗi (vd. sai tham số) → nghỉ 6 giờ
const SHOPEE_ID = /^sp-(\d+)-(\d+)$/;

export function emptyImageCache() {
  return { found: {}, miss: {}, pauseUntil: null, lastRun: null };
}

export function imagesPerRun(env) {
  return intEnv(env.MAX_IMAGES_PER_RUN, 40, 0, 45);
}

/** Sản phẩm cần ảnh: nhập tay, chưa có ảnh nào, có mã Shopee, chưa thử trong 7 ngày. Bán chạy trước. */
export function imageTargets(overrides, cache, now = Date.now()) {
  return (overrides.products || [])
    .filter((p) => SHOPEE_ID.test(p.id) && !p.imageUrl && !overrides.images?.[p.id] && !cache.found[p.id])
    .filter((p) => !(now - (Date.parse(cache.miss[p.id]) || 0) < IMAGE_RETRY_MS))
    .sort((a, b) => (b.sold || 0) - (a.sold || 0));
}

/** Gọi API cho tối đa `budget` sản phẩm; sửa `cache` tại chỗ. */
export async function backfillImages(env, overrides, cache, { budget, fetchImpl = fetch, now = Date.now() }) {
  const stats = { added: 0, missing: 0, failed: 0, pending: 0, requests: 0, errors: [], paused: false };
  if (cache.pauseUntil && now < Date.parse(cache.pauseUntil)) {
    stats.paused = true;
    return stats;
  }
  // Dọn ảnh của sản phẩm đã xóa
  const alive = new Set((overrides.products || []).map((p) => p.id));
  for (const id of Object.keys(cache.found)) if (!alive.has(id)) delete cache.found[id];
  for (const id of Object.keys(cache.miss)) if (!alive.has(id)) delete cache.miss[id];

  const targets = imageTargets(overrides, cache, now);
  const batch = targets.slice(0, Math.max(0, budget));
  stats.pending = targets.length - batch.length;
  if (!batch.length) return stats;

  const results = await pool(batch, 4, (p) => {
    const [, shopId, itemId] = SHOPEE_ID.exec(p.id);
    return fetchItemImage(env, shopId, itemId, fetchImpl);
  });
  stats.requests = batch.length;
  results.forEach((r, i) => {
    const id = batch[i].id;
    if (r.status === "fulfilled" && r.value) {
      cache.found[id] = r.value;
      delete cache.miss[id];
      stats.added++;
    } else if (r.status === "fulfilled") {
      cache.miss[id] = new Date(now).toISOString();
      stats.missing++;
    } else {
      stats.failed++;
      if (stats.errors.length < 5) stats.errors.push(`Ảnh ${id}: ${r.reason?.message || r.reason}`);
    }
  });
  if (stats.failed === batch.length) cache.pauseUntil = new Date(now + IMAGE_PAUSE_MS).toISOString();
  else cache.pauseUntil = null;
  return stats;
}

function summary(stats, now) {
  const { errors, ...rest } = stats;
  return { at: new Date(now).toISOString(), ...rest, errors };
}

/** Cron mỗi giờ: chỉ gắn ảnh. Không có key hoặc không còn gì để làm thì không ghi KV. */
export async function runImageJob(env, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!hasShopeeCreds(env)) return { skipped: "Chưa có key Shopee Open API" };
  const kv = env.DATA;
  const [overrides, stored] = await Promise.all([getJSON(kv, KEYS.overrides, null), getJSON(kv, KEYS.imageCache, null)]);
  if (!overrides?.products?.length) return { skipped: "Chưa có sản phẩm nhập tay" };
  const cache = { ...emptyImageCache(), ...(stored || {}) };
  const before = JSON.stringify(cache);
  const stats = await backfillImages(env, overrides, cache, { budget: imagesPerRun(env), fetchImpl, now });
  if (stats.paused || (!stats.requests && JSON.stringify(cache) === before)) return stats;
  cache.lastRun = summary(stats, now);
  await putJSON(kv, KEYS.imageCache, cache);
  if (stats.added) await rebuildCatalog(env, overrides);
  return stats;
}

export { summary as imageRunSummary };
