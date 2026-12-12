// Gắn link affiliate tự động.
//
// Thứ tự ưu tiên khi ghép catalog (xem resolveLink trong catalog.js):
//   1. link chủ trang dán tay (overrides.links[id])
//   2. link nguồn trả về sẵn (offerLink của Shopee API, hoặc link affiliate nhập kèm sản phẩm)
//   3. link tự sinh từ productUrl qua generateShortLink, lưu cache để không sinh lại mỗi ngày

import { generateShortLink } from "./shopee.js";
import { pool } from "./util.js";

const SHOPEE_SHORT_HOSTS = new Set(["s.shopee.vn", "shope.ee", "shp.ee", "vn.shp.ee"]);

/**
 * Phân loại link:
 *   "shopee-aff"     link affiliate rút gọn của Shopee
 *   "shopee-product" link trang sản phẩm shopee.vn thường (đổi được sang link affiliate)
 *   "shopee-other"   link shopee.vn khác (shop, tìm kiếm…)
 *   "tiktok"         link TikTok / TikTok Shop
 *   "other"          link khác, ""  không phải URL http(s)
 */
export function linkKind(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  const host = u.hostname.toLowerCase();
  if (SHOPEE_SHORT_HOSTS.has(host)) return "shopee-aff";
  if (host === "shopee.vn" || host.endsWith(".shopee.vn")) {
    // Link affiliate dạng dài: shopee.vn/...?utm_medium=affiliates&utm_source=an_<id>
    const medium = (u.searchParams.get("utm_medium") || "").toLowerCase();
    if (medium === "affiliates" || /^an_/.test(u.searchParams.get("utm_source") || "")) return "shopee-aff";
    if (/-i\.\d+\.\d+/.test(u.pathname) || /^\/product\/\d+\/\d+/.test(u.pathname)) return "shopee-product";
    return "shopee-other";
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
  return "other";
}

/**
 * Cần tự sinh link khi: có link sản phẩm shopee.vn thường, chưa có trong cache, và chưa có
 * link affiliate thật (affiliateUrl rỗng, hoặc chính là link thường do nhập lúc chưa có key API).
 */
export function needsShortLink(p, cache, manualLinks = {}) {
  if (!p || !p.productUrl || cache[p.productUrl]) return false;
  if (linkKind(p.productUrl) !== "shopee-product") return false;
  if (p.id && manualLinks[p.id]) return false;
  return !p.affiliateUrl || p.affiliateUrl === p.productUrl;
}

/**
 * Mọi đối tượng có thể cần link tự sinh: sản phẩm tay, sản phẩm nguồn, và link dán tay
 * là link shopee.vn thường (biểu diễn bằng { productUrl }).
 */
export function linkTargets(overrides, sourceItems) {
  const manualLinkTargets = Object.values(overrides.links || {})
    .filter((url) => linkKind(url) === "shopee-product")
    .map((url) => ({ id: "", productUrl: url }));
  return [...(overrides.products || []), ...sourceItems, ...manualLinkTargets];
}

/**
 * Sinh link affiliate cho các sản phẩm cần, tối đa `budget` link mỗi lần (giới hạn
 * subrequest của gói Free). Ghi kết quả thẳng vào `cache`.
 */
export async function autoLink(env, products, cache, { budget, manualLinks = {}, fetchImpl = fetch } = {}) {
  const todo = [...new Set(products.filter((p) => needsShortLink(p, cache, manualLinks)).map((p) => p.productUrl))];
  const picked = todo.slice(0, Math.max(0, budget));
  const results = await pool(picked, 4, (url) => generateShortLink(env, url, fetchImpl));
  const errors = [];
  let added = 0;
  results.forEach((r, i) => {
    if (r.status === "fulfilled") {
      cache[picked[i]] = r.value;
      added++;
    } else {
      errors.push(`Tạo link cho ${picked[i].slice(0, 80)}: ${r.reason?.message || r.reason}`);
    }
  });
  return { added, failed: errors.length, pending: todo.length - picked.length, errors };
}

/** Bỏ khỏi cache những link không còn sản phẩm nào dùng, tránh cache phình mãi. */
export function pruneCache(cache, products) {
  const inUse = new Set(products.map((p) => p.productUrl).filter(Boolean));
  let removed = 0;
  for (const url of Object.keys(cache)) {
    if (!inUse.has(url)) {
      delete cache[url];
      removed++;
    }
  }
  return removed;
}
