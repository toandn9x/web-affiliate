// Ghép catalog công khai = sản phẩm chủ trang nhập + sản phẩm từ Shopee API (khi có key) + link tự sinh.

import { FALLBACK_CATEGORY } from "./categories.js";
import { CATEGORY_ORDER } from "./config.js";
import { buildSections } from "./trends.js";
import { KEYS, getJSON, intEnv, putJSON, validUrl } from "./util.js";

const STALE_AFTER_MS = 36 * 3600 * 1000;

// Tăng số này khi đổi nhãn/định dạng catalog: catalog cũ trong KV sẽ tự được ghép lại ở lần đọc đầu
// sau khi deploy (không phải chờ job 06:00). 2 = bỏ ngày cập nhật khỏi nhãn trang chủ.
// 3 = thêm mục trang chủ (tăng nhanh / vừa giảm giá / mới thêm) tính từ các lần nhập file.
// 4 = nhãn nguồn "Shopee Affiliate" → "Shopee Shop", link sang shopee.vn.
// 5 = bỏ dữ liệu mẫu Metric: chỉ còn sản phẩm nhập tay + sản phẩm từ Shopee API.
export const CATALOG_VERSION = 5;

export function emptyOverrides() {
  // links: {id: url}  cats: {id: danh mục sửa tay}  images: {id: link ảnh gắn tay}
  // products: sản phẩm thêm tay  hidden: id bị ẩn
  return { links: {}, cats: {}, images: {}, products: [], hidden: [] };
}

/** Chưa có nguồn tự động (chưa có key Shopee API): trang chỉ gồm sản phẩm chủ trang nhập. */
export function emptySources() {
  return { source: "none", fetchedAt: null, items: [] };
}

export function catalogSize(env) {
  return intEnv(env.CATALOG_SIZE, 60, 8, 300);
}

/**
 * Nhãn hiển thị trên trang, tùy nguồn dữ liệu. Trang chủ không hiện ngày cập nhật (theo yêu cầu chủ trang),
 * nên periodText để trống với dữ liệu thật; ngày vẫn có ở updatedAt cho ai cần.
 */
export function metaFor(sources, now = Date.now()) {
  if (sources?.source === "shopee-api") {
    const fetched = Date.parse(sources.fetchedAt) || now;
    return {
      source: "shopee-api",
      sourceName: "Shopee Shop",
      sourceUrl: "https://shopee.vn",
      kicker: "Bán chạy trên Shopee",
      periodText: "",
      soldLabel: "Đã bán",
      priceLabel: "Giá tham khảo",
      updatedAt: sources.fetchedAt,
      stale: now - fetched > STALE_AFTER_MS,
    };
  }
  if (sources?.source === "manual") return manualMeta(sources.items || [], now);
  return { ...manualMeta([], now), source: "none" }; // chưa có sản phẩm nào
}

/** Nhãn cho danh sách do chủ trang tự nhập (CSV/dán tay): giá và lượt bán là số ghi nhận lúc nhập. */
function manualMeta(items, now) {
  const stamps = items.map((p) => Math.max(Date.parse(p.updatedAt) || 0, Date.parse(p.addedAt) || 0));
  const latest = Math.max(0, ...stamps);
  const tiktok = items.some((p) => p.platform === "tiktok");
  const shopee = items.some((p) => p.platform !== "tiktok");
  const [sourceName, sourceUrl] =
    tiktok && shopee ? ["Shopee & TikTok Shop", ""]
    : tiktok ? ["TikTok Shop", "https://shop.tiktok.com"]
    : ["Shopee Shop", "https://shopee.vn"];
  return {
    source: "manual",
    sourceName,
    sourceUrl,
    kicker: "Bạn chưa biết mua gì? để chúng tôi gợi ý nhé ^^",
    periodText: "",
    soldLabel: "Đã bán",
    priceLabel: "Giá tham khảo",
    updatedAt: latest ? new Date(latest).toISOString() : null,
    stale: false,
  };
}

/** Trả [link, nguồn link]: manual (dán tay) > api (offerLink) > auto (tự sinh) > link thường. */
function resolveLink(p, manualLinks, cache) {
  const manual = manualLinks[p.id];
  if (validUrl(manual)) return [validUrl(cache[manual]) ? cache[manual] : manual, "manual"];
  const own = validUrl(p.affiliateUrl) ? p.affiliateUrl : "";
  if (own && own !== p.productUrl) return [own, p.source === "shopee-api" ? "api" : "manual"];
  const generated = p.productUrl ? cache[p.productUrl] : "";
  if (validUrl(generated)) return [generated, "auto"];
  if (own) return [own, "manual"]; // link shopee.vn thường, chưa đổi được
  return ["", ""];
}

function toPublic(p, ov, cache, apiImages) {
  const [affiliateUrl, linkSource] = resolveLink(p, ov.links, cache);
  const out = {
    id: p.id,
    platform: p.platform === "tiktok" ? "tiktok" : "shopee",
    cat: ov.cats[p.id] || p.cat || FALLBACK_CATEGORY,
    brand: p.brand || "",
    name: p.name,
    price: Math.round(+p.price || 0),
    sold: Math.round(+p.sold || 0),
    imageUrl: ov.images[p.id] || p.imageUrl || apiImages[p.id] || "", // gắn tay > có sẵn > tìm qua API
    affiliateUrl,
    linkSource,
    imgSource: p.imgSource || "",
  };
  if (p.source === "manual") out.manual = true;
  return out;
}

function categoriesOf(products) {
  const present = new Set(products.map((p) => p.cat));
  const known = CATEGORY_ORDER.filter((c) => present.has(c));
  const extra = [...present]
    .filter((c) => !CATEGORY_ORDER.includes(c) && c !== FALLBACK_CATEGORY)
    .sort((a, b) => a.localeCompare(b, "vi"));
  return [...known, ...extra, ...(present.has(FALLBACK_CATEGORY) ? [FALLBACK_CATEGORY] : [])];
}

/**
 * Sản phẩm thêm tay luôn được giữ; sản phẩm từ Shopee API xếp theo lượt bán và lấp cho đủ `size`.
 * Sản phẩm trong overrides.hidden bị bỏ qua.
 */
export function assemble({ sources, overrides, linkCache = {}, imageCache = null, size = 60, now = Date.now() }) {
  const ov = { ...emptyOverrides(), ...(overrides || {}) };
  ov.links ||= {};
  ov.cats ||= {};
  ov.images ||= {};
  const hidden = new Set(ov.hidden);
  const seen = new Set();
  const keep = (p) => p && p.id && p.name && !hidden.has(p.id) && !seen.has(p.id) && seen.add(p.id);

  const manual = ov.products.filter(keep);
  // Chỉ lấp bằng dữ liệu Shopee API. KV có thể còn "sources" dữ liệu mẫu cũ (source "seed") → bỏ qua.
  const fillers = sources?.source === "shopee-api" ? sources.items || [] : [];
  const fromSource = fillers.filter(keep).sort((a, b) => (b.sold || 0) - (a.sold || 0));
  const picked = [...manual, ...fromSource.slice(0, Math.max(0, size - manual.length))];

  const apiImages = imageCache?.found || {};
  const products = picked.map((p) => toPublic(p, ov, linkCache, apiImages));
  const meta =
    manual.length && sources?.source !== "shopee-api"
      ? metaFor({ source: "manual", items: manual }, now)
      : metaFor(sources, now);
  meta.categories = categoriesOf(products);
  meta.linked = products.filter((p) => p.affiliateUrl).length;
  // Mục trang chủ từ lịch sử giá/đã bán của sản phẩm nhập tay; "top" = bán chạy nhất như trước
  const sections = buildSections(manual, new Map(products.map((p) => [p.id, p])));
  sections.top = [...products].sort((a, b) => b.sold - a.sold).slice(0, 12).map((p) => p.id);
  return { version: CATALOG_VERSION, generatedAt: new Date(now).toISOString(), meta, sections, products };
}

/** Ghép lại catalog từ dữ liệu đã lưu (không gọi Shopee) — dùng sau mỗi thao tác quản trị. */
export async function rebuildCatalog(env, overrides) {
  const kv = env.DATA;
  const [sources, linkCache, imageCache] = await Promise.all([
    getJSON(kv, KEYS.sources, null),
    getJSON(kv, KEYS.linkCache, {}),
    getJSON(kv, KEYS.imageCache, null),
  ]);
  const catalog = assemble({ sources: sources || emptySources(), overrides, linkCache, imageCache, size: catalogSize(env) });
  await putJSON(kv, KEYS.catalog, catalog);
  return catalog;
}
