// API quản trị — cần header "Authorization: Bearer <ADMIN_TOKEN>".
//
//   GET    /api/admin/status            kết quả lần chạy job gần nhất + cấu hình
//   POST   /api/admin/run               chạy job tổng hợp ngay
//   PUT    /api/admin/links             { id, url }  gắn/đổi link cho 1 sản phẩm (url rỗng = bỏ link tay)
//   POST   /api/admin/products          thêm sản phẩm tay (vd. sản phẩm TikTok Shop)
//   POST   /api/admin/import            { text, cat }  nhập hàng loạt từ CSV / danh sách dán
//                                        (cat rỗng/"auto" = tự phân loại theo tên sản phẩm)
//   PUT    /api/admin/category          { id, cat }  sửa danh mục 1 sản phẩm (cat rỗng = bỏ sửa tay)
//   PUT    /api/admin/image             { id, url }  gắn link ảnh cho 1 sản phẩm (url rỗng = bỏ)
//   PUT    /api/admin/images            { items: [{id, url}] }  gắn nhiều ảnh 1 lần
//   POST   /api/admin/upload-image      bytes ảnh (đã thu nhỏ) → { url } — xem uploads.js
//   DELETE /api/admin/products/:id      xóa 1 sản phẩm (nhập tay: xóa hẳn; lấy tự động: ẩn để job không đưa lại)
//   POST   /api/admin/products/delete   { ids: [...] }  xóa nhiều sản phẩm trong 1 lần
//   POST   /api/admin/unhide            khôi phục mọi sản phẩm lấy tự động đã xóa

import { FALLBACK_CATEGORY, KNOWN_CATEGORIES, resolveCategory } from "./categories.js";
import { CATEGORY_ORDER, getQueries } from "./config.js";
import { catalogSize, emptyOverrides, rebuildCatalog } from "./catalog.js";
import { emptyImageCache, imageTargets, imagesPerRun } from "./images.js";
import { uploadImage } from "./uploads.js";
import { recordSnapshot, vnDay } from "./trends.js";
import { parseImport } from "./importer.js";
import { runJob } from "./job.js";
import { autoLink, linkKind } from "./links.js";
import { generateShortLink, hasShopeeCreds } from "./shopee.js";
import { KEYS, getJSON, json, num, putJSON, str, validUrl } from "./util.js";

const MAX_BODY = 32 * 1024;
const MAX_IMPORT_BODY = 512 * 1024;
const MAX_IMPORT_ROWS = 500;
// Không giới hạn tổng số sản phẩm nhập tay (chủ trang chọn 12/2026). Mỗi thao tác ghép lại cả danh sách nên càng nhiều
// sản phẩm càng chậm (đo: ~16ms/1.000 sp mỗi lần lưu); quá giới hạn CPU của gói miễn phí thì Cloudflare dừng request
// → không ghi gì, trang quản trị báo lỗi (xem api() trong public/admin/index.html).
const MAX_HIDDEN = 2000;
const MAX_LINKS = 2000;
const MAX_DELETE = 1000;
const MAX_DELETE_BODY = 96 * 1024;
const MAX_IMAGES_BODY = 384 * 1024;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** So sánh token theo thời gian hằng (băm trước để không lộ độ dài). */
async function authorized(request, token) {
  const header = request.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!given) return false;
  const [a, b] = await Promise.all([digest(given), digest(token)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function readBody(request, max = MAX_BODY) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > max) throw new HttpError(413, "Dữ liệu gửi lên quá lớn.");
  const text = await request.text();
  if (text.length > max) throw new HttpError(413, "Dữ liệu gửi lên quá lớn.");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "Body phải là JSON.");
  }
}

async function loadOverrides(env) {
  return { ...emptyOverrides(), ...((await getJSON(env.DATA, KEYS.overrides, null)) || {}) };
}

async function saveAndRebuild(env, overrides) {
  await putJSON(env.DATA, KEYS.overrides, overrides);
  return rebuildCatalog(env, overrides);
}

/**
 * Xử lý link chủ trang dán vào:
 *   - link affiliate / TikTok / link khác  → dùng nguyên văn
 *   - link sản phẩm shopee.vn thường        → thử đổi ngay sang link affiliate (s.shopee.vn);
 *     chưa đổi được thì giữ productUrl để job hằng ngày sinh lại.
 */
async function applyLink(env, url) {
  if (linkKind(url) !== "shopee-product") return { affiliateUrl: url, productUrl: "", converted: false, warning: "" };
  if (!hasShopeeCreds(env)) {
    return {
      affiliateUrl: url,
      productUrl: url,
      converted: false,
      warning: "Đây là link sản phẩm Shopee thường, chưa phải link affiliate. Cấu hình SHOPEE_APP_ID/SHOPEE_SECRET để Worker tự đổi.",
    };
  }
  try {
    return { affiliateUrl: await generateShortLink(env, url), productUrl: url, converted: true, warning: "" };
  } catch (err) {
    return {
      affiliateUrl: "",
      productUrl: url,
      converted: false,
      warning: `Chưa đổi được sang link affiliate (${err.message}) — job hằng ngày sẽ thử lại.`,
    };
  }
}

async function putLink(request, env) {
  const body = await readBody(request);
  const id = str(body.id, 80);
  const url = str(body.url, 2000);
  if (!id) throw new HttpError(400, "Thiếu id sản phẩm.");
  if (url && !validUrl(url)) throw new HttpError(400, "Link chưa đúng định dạng — cần bắt đầu bằng https://");

  const overrides = await loadOverrides(env);
  const manual = overrides.products.find((p) => p.id === id);
  const result = url ? await applyLink(env, url) : { affiliateUrl: "", productUrl: "", converted: false, warning: "" };

  if (manual) {
    // Sản phẩm thêm tay: link nằm ngay trong bản ghi sản phẩm.
    manual.affiliateUrl = result.affiliateUrl;
    manual.productUrl = result.productUrl;
  } else if (!url) {
    delete overrides.links[id];
  } else {
    if (!(id in overrides.links) && Object.keys(overrides.links).length >= MAX_LINKS) {
      throw new HttpError(409, "Đã đạt giới hạn số link tay.");
    }
    overrides.links[id] = result.affiliateUrl || url;
  }
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, url: result.affiliateUrl, converted: result.converted, warning: result.warning, catalog });
}

async function addProduct(request, env) {
  const body = await readBody(request);
  const name = str(body.name);
  const link = str(body.link ?? body.affiliateUrl, 2000);
  const imageUrl = str(body.imageUrl, 2000);
  if (!name) throw new HttpError(400, "Thiếu tên sản phẩm.");
  if (!validUrl(link)) throw new HttpError(400, "Link chưa đúng định dạng — cần bắt đầu bằng https://");
  if (imageUrl && !validUrl(imageUrl)) throw new HttpError(400, "Link ảnh chưa đúng định dạng.");

  const overrides = await loadOverrides(env);

  const product = {
    id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    source: "manual",
    platform: body.platform === "tiktok" ? "tiktok" : "shopee",
    cat: resolveCategory({ name, chosen: body.cat === "auto" ? "" : str(body.cat, 60) }).cat,
    brand: str(body.brand, 120),
    name,
    price: Math.max(0, Math.round(num(body.price))),
    sold: Math.max(0, Math.round(num(body.sold))),
    imageUrl,
    addedAt: new Date().toISOString(),
  };
  const result = await applyLink(env, link);
  product.affiliateUrl = result.affiliateUrl;
  product.productUrl = result.productUrl;
  recordSnapshot(product, vnDay());

  overrides.products.unshift(product);
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, id: product.id, url: result.affiliateUrl, converted: result.converted, warning: result.warning, catalog }, 201);
}

/** Nhập hàng loạt từ CSV (vd. file "Lấy link hàng loạt" của Shopee) hoặc danh sách dán tay. */
async function importProducts(request, env) {
  const body = await readBody(request, MAX_IMPORT_BODY);
  const chosen = body.cat === "auto" ? "" : str(body.cat, 60); // "" = tự nhận theo tên
  const { items, skipped, format } = parseImport(String(body.text || ""), { defaultCat: chosen, maxRows: MAX_IMPORT_ROWS });
  if (!items.length) {
    const first = skipped[0];
    throw new HttpError(400, first ? `Không nhập được dòng nào (dòng ${first.line}: ${first.reason}).` : "Không tìm thấy sản phẩm nào trong nội dung đã dán.");
  }

  const creds = hasShopeeCreds(env);
  const overrides = await loadOverrides(env);
  const byId = new Map(overrides.products.map((p) => [p.id, p]));
  const fresh = [];
  let added = 0;
  let updated = 0;
  let rawLinks = 0;
  const catStats = { file: 0, chosen: 0, auto: 0, kept: 0, fallback: 0 };
  const byCat = {};
  const today = vnDay();
  let snapshots = 0;
  for (const { line, catHow, ...item } of items) {
    const existing = byId.get(item.id);
    if (!item.affiliateUrl && item.productUrl) {
      rawLinks++;
      // Chưa có key API: tạm dùng link thường để nút vẫn bấm được; có key thì job sẽ đổi.
      if (!creds) item.affiliateUrl = item.productUrl;
    }
    if (existing) {
      // Tên mới không nhận ra danh mục → giữ danh mục cũ thay vì đổi thành "Khác".
      if (catHow === "fallback" && existing.cat && existing.cat !== FALLBACK_CATEGORY) item.cat = existing.cat;
      // Chỉ ghi đè trường có giá trị (file mới thiếu ảnh/giá thì giữ dữ liệu cũ).
      for (const [k, v] of Object.entries(item)) if (v !== "" && v !== 0) existing[k] = v;
      existing.updatedAt = new Date().toISOString();
      if (recordSnapshot(existing, today)) snapshots++;
      updated++;
    } else {
      item.addedAt = new Date().toISOString();
      if (recordSnapshot(item, today)) snapshots++;
      fresh.push(item);
      byId.set(item.id, item);
      added++;
    }
    // Thống kê theo danh mục hiện trên trang (đã tính danh mục sửa tay)
    const shown = overrides.cats[item.id] || item.cat;
    const how = catHow === "fallback" && shown !== FALLBACK_CATEGORY ? "kept" : catHow;
    catStats[how]++;
    byCat[shown] = (byCat[shown] || 0) + 1;
  }
  overrides.products = [...fresh, ...overrides.products];

  let generated = 0;
  if (creds && rawLinks) {
    const cache = await getJSON(env.DATA, KEYS.linkCache, {});
    const r = await autoLink(env, overrides.products, cache, { budget: 20, manualLinks: overrides.links });
    generated = r.added;
    if (r.added) await putJSON(env.DATA, KEYS.linkCache, cache);
  }
  const warning =
    rawLinks && !creds
      ? `${rawLinks} sản phẩm chỉ có link shopee.vn thường (chưa phải link affiliate) — nên dùng cột Offer Link / link s.shopee.vn.`
      : "";
  const catalog = await saveAndRebuild(env, overrides);
  return json({
    ok: true, format, added, updated, generated, snapshots,
    sections: { hot: catalog.sections.hot.length, drop: catalog.sections.drop.length, fresh: catalog.sections.fresh.length },
    categories: { ...catStats, byCat },
    skippedCount: skipped.length, skipped: skipped.slice(0, 20),
    warning, catalog,
  });
}

/** Sửa danh mục của 1 sản phẩm (cả sản phẩm từ nguồn lẫn sản phẩm tay). cat rỗng = bỏ sửa tay. */
async function putCategory(request, env) {
  const body = await readBody(request);
  const id = str(body.id, 80);
  const cat = str(body.cat, 60);
  if (!id) throw new HttpError(400, "Thiếu id sản phẩm.");
  const overrides = await loadOverrides(env);
  if (!cat) delete overrides.cats[id];
  else {
    if (!(id in overrides.cats) && Object.keys(overrides.cats).length >= MAX_LINKS) {
      throw new HttpError(409, "Đã đạt giới hạn số danh mục sửa tay.");
    }
    overrides.cats[id] = cat;
  }
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, catalog });
}

/** Gắn ảnh vào overrides: sản phẩm nhập tay lưu thẳng vào sản phẩm, còn lại lưu overrides.images. */
function applyImage(overrides, id, url, byId) {
  const own = byId.get(id);
  if (own) {
    own.imageUrl = url;
    delete overrides.images[id];
  } else if (!url) {
    delete overrides.images[id];
  } else {
    if (!(id in overrides.images) && Object.keys(overrides.images).length >= MAX_LINKS) {
      throw new HttpError(409, "Đã đạt giới hạn số ảnh gắn tay.");
    }
    overrides.images[id] = url;
  }
}

/** Gắn ảnh cho 1 sản phẩm (file CSV của Shopee không có cột ảnh). url rỗng = bỏ ảnh gắn tay. */
async function putImage(request, env) {
  const body = await readBody(request);
  const id = str(body.id, 80);
  const url = str(body.url, 2000);
  if (!id) throw new HttpError(400, "Thiếu id sản phẩm.");
  if (url && !validUrl(url)) throw new HttpError(400, "Link ảnh chưa đúng định dạng — cần bắt đầu bằng https://");
  const overrides = await loadOverrides(env);
  applyImage(overrides, id, url, new Map(overrides.products.map((p) => [p.id, p])));
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, catalog });
}

/** Gắn nhiều ảnh trong 1 lần ghi KV — dùng cho nút “Lấy ảnh” chạy trên trang Shopee. */
async function putImages(request, env) {
  const body = await readBody(request, MAX_IMAGES_BODY);
  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length) throw new HttpError(400, "Không có ảnh nào để gắn.");
  if (items.length > MAX_DELETE) throw new HttpError(400, `Tối đa ${MAX_DELETE} ảnh mỗi lần.`);
  const overrides = await loadOverrides(env);
  const byId = new Map(overrides.products.map((p) => [p.id, p]));
  let applied = 0;
  let invalid = 0;
  for (const it of items) {
    const id = str(it?.id, 80);
    const url = str(it?.url, 2000);
    if (!id || !validUrl(url)) {
      invalid++;
      continue;
    }
    applyImage(overrides, id, url, byId);
    applied++;
  }
  if (!applied) throw new HttpError(400, "Không có link ảnh hợp lệ.");
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, applied, invalid, catalog });
}

/**
 * Xóa sản phẩm khỏi trang: sản phẩm nhập tay bị xóa hẳn; sản phẩm lấy từ Shopee API
 * được ghi vào danh sách ẩn để job hằng ngày không đưa lại (khôi phục được bằng /unhide).
 */
function removeProducts(overrides, ids) {
  const wanted = new Set(ids);
  const manualIds = new Set(overrides.products.filter((p) => wanted.has(p.id)).map((p) => p.id));
  const toHide = ids.filter((id) => !manualIds.has(id) && !overrides.hidden.includes(id));
  if (overrides.hidden.length + toHide.length > MAX_HIDDEN) {
    throw new HttpError(409, `Đã đạt giới hạn ${MAX_HIDDEN} sản phẩm ẩn — bấm “Khôi phục” bớt rồi thử lại.`);
  }
  overrides.products = overrides.products.filter((p) => !manualIds.has(p.id));
  overrides.hidden.push(...toHide);
  for (const id of wanted) {
    delete overrides.links[id];
    delete overrides.cats[id];
    delete overrides.images[id];
  }
  return { deleted: manualIds.size, hidden: ids.length - manualIds.size };
}

async function deleteProduct(env, id) {
  if (!id) throw new HttpError(400, "Thiếu id sản phẩm.");
  const overrides = await loadOverrides(env);
  const { deleted } = removeProducts(overrides, [id]);
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, action: deleted ? "deleted" : "hidden", catalog });
}

/** Xóa nhiều sản phẩm trong 1 lần ghi KV (gói Free giới hạn 1.000 lượt ghi/ngày). */
async function deleteMany(request, env) {
  const body = await readBody(request, MAX_DELETE_BODY);
  const raw = Array.isArray(body.ids) ? body.ids : [];
  const ids = [...new Set(raw.map((x) => str(x, 80)).filter(Boolean))];
  if (!ids.length) throw new HttpError(400, "Chưa chọn sản phẩm nào.");
  if (ids.length > MAX_DELETE) throw new HttpError(400, `Tối đa ${MAX_DELETE} sản phẩm mỗi lần xóa.`);
  const overrides = await loadOverrides(env);
  const result = removeProducts(overrides, ids);
  const catalog = await saveAndRebuild(env, overrides);
  return json({ ok: true, ...result, catalog });
}

async function status(env) {
  const [lastRun, overrides, imageCache] = await Promise.all([
    getJSON(env.DATA, KEYS.lastRun, null),
    loadOverrides(env),
    getJSON(env.DATA, KEYS.imageCache, null),
  ]);
  const cache = { ...emptyImageCache(), ...(imageCache || {}) };
  const { queries, error } = getQueries(env);
  return json({
    lastRun,
    config: {
      shopeeApi: hasShopeeCreds(env),
      queries: queries.length,
      queriesError: error,
      catalogSize: catalogSize(env),
      schedule: "06:00 mỗi ngày (giờ Việt Nam)",
      imagesPerRun: imagesPerRun(env),
    },
    images: {
      waiting: imageTargets(overrides, cache).length, // sản phẩm nhập tay chưa có ảnh, chờ job tìm
      found: Object.keys(cache.found).length,
      notOnApi: Object.keys(cache.miss).length,
      pauseUntil: cache.pauseUntil,
      lastRun: cache.lastRun,
    },
    categories: [...new Set([...CATEGORY_ORDER, ...KNOWN_CATEGORIES, FALLBACK_CATEGORY])],
    overrides: {
      links: Object.keys(overrides.links).length,
      cats: Object.keys(overrides.cats).length,
      images: Object.keys(overrides.images).length,
      products: overrides.products.length,
      hidden: overrides.hidden.length,
    },
  });
}

export async function handleAdmin(request, env, url) {
  if (!env.ADMIN_TOKEN) return json({ error: "ADMIN_TOKEN chưa được cấu hình trên Worker." }, 503);
  if (!(await authorized(request, env.ADMIN_TOKEN))) return json({ error: "Sai mã quản trị." }, 401);

  const path = url.pathname.replace(/^\/api\/admin/, "");
  const method = request.method;
  try {
    if (method === "GET" && path === "/status") return await status(env);
    if (method === "POST" && path === "/run") {
      const result = await runJob(env, { trigger: "manual" });
      const catalog = await getJSON(env.DATA, KEYS.catalog, null);
      return json({ ok: true, status: result, catalog });
    }
    if (method === "PUT" && path === "/links") return await putLink(request, env);
    if (method === "PUT" && path === "/category") return await putCategory(request, env);
    if (method === "PUT" && path === "/image") return await putImage(request, env);
    if (method === "PUT" && path === "/images") return await putImages(request, env);
    if (method === "POST" && path === "/upload-image") return await uploadImage(request, env);
    if (method === "POST" && path === "/products") return await addProduct(request, env);
    if (method === "POST" && path === "/import") return await importProducts(request, env);
    if (method === "POST" && path === "/products/delete") return await deleteMany(request, env);
    if (method === "DELETE" && path.startsWith("/products/")) {
      return await deleteProduct(env, decodeURIComponent(path.slice("/products/".length)));
    }
    if (method === "POST" && path === "/unhide") {
      const overrides = await loadOverrides(env);
      const count = overrides.hidden.length;
      overrides.hidden = [];
      const catalog = await saveAndRebuild(env, overrides);
      return json({ ok: true, unhidden: count, catalog });
    }
    return json({ error: "Không có API này." }, 404);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    throw err;
  }
}
