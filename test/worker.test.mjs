import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import worker from "../src/index.js";
import { runJob } from "../src/job.js";
import { assemble, emptySources } from "../src/catalog.js";
import { linkKind, needsShortLink } from "../src/links.js";
import { mapOffer, offersQuery, signedHeaders } from "../src/shopee.js";
import { getQueries, DEFAULT_SHOPEE_QUERIES } from "../src/config.js";
import { KEYS } from "../src/util.js";
import { apiSources, fakeShopee, makeEnv } from "./fakes.mjs";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("Shopee client", () => {
  test("chữ ký = sha256(appId + timestamp + payload + secret)", async () => {
    const payload = JSON.stringify({ query: "{ x }" });
    const h = await signedHeaders("123", "s3cr3t", payload, 1_765_000_000_123);
    const expected = createHash("sha256").update(`1231765000000${payload}s3cr3t`).digest("hex");
    assert.equal(h.authorization, `SHA256 Credential=123, Timestamp=1765000000, Signature=${expected}`);
  });

  test("từ khóa có dấu ngoặc kép được escape đúng cú pháp GraphQL", () => {
    const q = offersQuery({ keyword: 'áo "hot"', cat: "x" }, 20);
    assert.match(q, /keyword: "áo \\"hot\\"", sortType: 2, page: 1, limit: 20/);
  });

  test("mapOffer bỏ sản phẩm không có giá, map đúng trường", () => {
    assert.equal(mapOffer({ itemId: 1, shopId: 2, productName: "X", priceMin: "" }, "c"), null);
    const p = mapOffer(
      { itemId: 9, shopId: 8, productName: "Kem", shopName: "S", priceMin: "159000.00", sales: 1234, offerLink: "https://s.shopee.vn/a", imageUrl: "javascript:alert(1)" },
      "Làm đẹp",
    );
    assert.equal(p.id, "sp-8-9");
    assert.equal(p.price, 159000);
    assert.equal(p.sold, 1234);
    assert.equal(p.affiliateUrl, "https://s.shopee.vn/a");
    assert.equal(p.imageUrl, "", "URL ảnh không phải http(s) bị loại");
  });

  test("SHOPEE_QUERIES sai định dạng → dùng mặc định và báo lỗi", () => {
    const r = getQueries({ SHOPEE_QUERIES: "{not json" });
    assert.equal(r.queries, DEFAULT_SHOPEE_QUERIES);
    assert.ok(r.error);
    const ok = getQueries({ SHOPEE_QUERIES: '[{"cat":"A","keyword":"k"},{"bad":1}]' });
    assert.deepEqual(ok.queries, [{ cat: "A", keyword: "k" }]);
  });
});

describe("Phân loại link", () => {
  test("linkKind", () => {
    assert.equal(linkKind("https://s.shopee.vn/abc"), "shopee-aff");
    assert.equal(linkKind("https://shopee.vn/Kem-chong-nang-i.123.456"), "shopee-product");
    assert.equal(linkKind("https://shopee.vn/product/123/456"), "shopee-product");
    assert.equal(linkKind("https://shopee.vn/search?keyword=x"), "shopee-other");
    assert.equal(linkKind("https://vt.tiktok.com/ZS123/"), "tiktok");
    assert.equal(linkKind("https://example.com"), "other");
    assert.equal(linkKind("javascript:alert(1)"), "");
  });

  test("link shopee.vn thường nhập lúc chưa có key vẫn được đổi sau", () => {
    const raw = "https://shopee.vn/product/1/2";
    assert.equal(needsShortLink({ id: "u1", productUrl: raw, affiliateUrl: raw }, {}), true);
    assert.equal(needsShortLink({ id: "u1", productUrl: raw, affiliateUrl: "https://s.shopee.vn/x" }, {}), false);
    assert.equal(needsShortLink({ id: "u1", productUrl: raw }, { [raw]: "https://s.shopee.vn/y" }), false);
  });
});

describe("Ghép catalog", () => {
  const sources = {
    source: "shopee-api",
    fetchedAt: "2026-12-11T23:00:00Z",
    items: [
      { id: "a", name: "A", cat: "Thời trang", price: 1, sold: 10, affiliateUrl: "https://s.shopee.vn/a", source: "shopee-api" },
      { id: "b", name: "B", cat: "Làm đẹp", price: 1, sold: 30, affiliateUrl: "https://s.shopee.vn/b", source: "shopee-api" },
      { id: "c", name: "C", cat: "Đồ gia dụng", price: 1, sold: 20, productUrl: "https://shopee.vn/product/1/3", source: "shopee-api" },
      { id: "d", name: "D", cat: "Làm đẹp", price: 1, sold: 5, source: "shopee-api" },
    ],
  };

  test("ưu tiên link: tay > API > tự sinh; ẩn; giới hạn số lượng; sản phẩm tay luôn giữ", () => {
    const overrides = {
      links: { a: "https://s.shopee.vn/manual-a" },
      products: [{ id: "u1", name: "Tay", cat: "Làm đẹp", price: 5, sold: 0, affiliateUrl: "https://vt.tiktok.com/x", platform: "tiktok", source: "manual" }],
      hidden: ["b"],
    };
    const cache = { "https://shopee.vn/product/1/3": "https://s.shopee.vn/gen-c" };
    const cat = assemble({ sources, overrides, linkCache: cache, size: 3, now: Date.parse("2026-12-12T01:00:00Z") });
    assert.deepEqual(cat.products.map((p) => p.id), ["u1", "c", "a"]); // b ẩn, d bị cắt vì size=3
    const byId = Object.fromEntries(cat.products.map((p) => [p.id, p]));
    assert.equal(byId.a.affiliateUrl, "https://s.shopee.vn/manual-a");
    assert.equal(byId.a.linkSource, "manual");
    assert.equal(byId.c.affiliateUrl, "https://s.shopee.vn/gen-c");
    assert.equal(byId.c.linkSource, "auto");
    assert.equal(byId.u1.manual, true);
    assert.deepEqual(cat.meta.categories, ["Làm đẹp", "Thời trang", "Đồ gia dụng"]);
    assert.equal(cat.meta.stale, false);
    assert.equal(cat.meta.linked, 3);
  });

  test("dữ liệu quá 36 giờ bị đánh dấu chưa cập nhật", () => {
    const cat = assemble({ sources, overrides: null, now: Date.parse("2026-12-14T00:00:00Z") });
    assert.equal(cat.meta.stale, true);
  });

  test("chưa có key, chưa nhập gì → danh sách trống; dữ liệu mẫu cũ còn trong KV bị bỏ qua", () => {
    const cat = assemble({ sources: emptySources(), overrides: null });
    assert.equal(cat.products.length, 0);
    assert.equal(cat.meta.source, "none");
    assert.equal(cat.meta.sourceName, "Shopee Shop");
    const oldSeed = { source: "seed", fetchedAt: null, items: [{ id: "m1", name: "Mẫu", cat: "Làm đẹp", price: 1, sold: 9, source: "seed" }] };
    const old = assemble({ sources: oldSeed, overrides: null });
    assert.equal(old.products.length, 0);
    assert.ok(!JSON.stringify(old.meta).includes("Metric"));
  });

  test("có sản phẩm tự nhập → nhãn chủ trang, không hiện ngày", () => {
    const products = [
      { id: "x1", name: "Sạc dự phòng", cat: "Điện tử & Phụ kiện", price: 225000, sold: 7000, affiliateUrl: "https://s.shopee.vn/a", source: "manual", addedAt: "2026-12-12T03:00:00Z" },
      { id: "x2", name: "Khăn giấy", cat: "Bách hóa/FMCG", price: 58000, sold: 600000, affiliateUrl: "https://s.shopee.vn/b", source: "manual", addedAt: "2026-12-10T03:00:00Z", updatedAt: "2026-12-12T18:30:00Z" },
    ];
    const cat = assemble({ sources: emptySources(), overrides: { products } });
    assert.equal(cat.meta.source, "manual");
    assert.equal(cat.meta.sourceName, "Shopee Shop");
    assert.equal(cat.meta.sourceUrl, "https://shopee.vn");
    assert.equal(cat.meta.kicker, "Bạn chưa biết mua gì? để chúng tôi gợi ý nhé ^^");
    assert.equal(cat.meta.periodText, ""); // trang chủ không hiện ngày cập nhật
    assert.equal(cat.meta.updatedAt, "2026-12-12T18:30:00.000Z"); // ngày vẫn giữ trong dữ liệu
    assert.ok(!JSON.stringify(cat.meta).includes("Metric"));
    assert.deepEqual(cat.products.map((p) => p.id), ["x1", "x2"]);

    const mixed = assemble({ sources: emptySources(), overrides: { products: [...products, { ...products[0], id: "x3", platform: "tiktok" }] } });
    assert.equal(mixed.meta.sourceName, "Shopee & TikTok Shop");
    assert.equal(mixed.meta.sourceUrl, "");
  });

  test("có key API → giữ nhãn Shopee dù có sản phẩm tự nhập, không hiện ngày", () => {
    const cat = assemble({ sources, overrides: { products: [{ id: "x1", name: "X", source: "manual", addedAt: "2026-12-01T00:00:00Z" }] }, now: Date.parse("2026-12-12T01:00:00Z") });
    assert.equal(cat.meta.source, "shopee-api");
    assert.equal(cat.meta.sourceName, "Shopee Shop");
    assert.equal(cat.meta.sourceUrl, "https://shopee.vn");
    assert.equal(cat.meta.periodText, "");
    assert.equal(cat.meta.updatedAt, "2026-12-11T23:00:00Z");
  });
});

describe("Job hằng ngày", () => {
  test("chưa có key Shopee → chỉ sản phẩm nhập tay, vẫn ghi catalog + lịch sử", async () => {
    const env = makeEnv();
    const s = await runJob(env, { now: Date.parse("2026-12-11T23:00:00Z") });
    assert.equal(s.source, "none");
    assert.equal(s.counts.catalog, 0);
    assert.match(s.notes[0], /SHOPEE_APP_ID/);
    assert.equal(env.DATA.json(KEYS.catalog).products.length, 0);
    assert.ok(env.DATA.json(KEYS.history("2026-12-12")), "ảnh chụp theo ngày giờ VN");
    const hist = env.DATA.puts.find((p) => p.key.startsWith("history:"));
    assert.equal(hist.options.expirationTtl, 90 * 24 * 3600);
  });

  test("có key → lấy từ Shopee, loại trùng, dùng offerLink, tự sinh link cho sản phẩm tay", async () => {
    const shopee = fakeShopee();
    const env = makeEnv({
      SHOPEE_APP_ID: shopee.appId,
      SHOPEE_SECRET: shopee.secret,
      SHOPEE_SUB_ID: "radar, x-y",
      SHOPEE_QUERIES: JSON.stringify([
        { cat: "Làm đẹp", keyword: "kem chống nắng" },
        { cat: "Thời trang", keyword: "áo thun" },
      ]),
    });
    const raw = "https://shopee.vn/Ao-i.55.66";
    await env.DATA.put(KEYS.overrides, JSON.stringify({
      links: {},
      hidden: [],
      products: [{ id: "u1", name: "Áo tay", cat: "Thời trang", price: 1, sold: 0, productUrl: raw, affiliateUrl: "", source: "manual" }],
    }));

    const s = await runJob(env, { fetchImpl: shopee.fetchImpl });
    assert.equal(shopee.calls.badSignature, 0, "chữ ký hợp lệ");
    assert.equal(s.ok, true, JSON.stringify(s.errors));
    assert.equal(s.source, "shopee-api");
    assert.deepEqual(shopee.calls.offers.sort(), ["kem chống nắng", "áo thun"].sort());
    // 2 từ khóa × (A, B) + 1 sản phẩm chung; sản phẩm không giá bị loại
    assert.equal(s.counts.fetched, 5);
    assert.equal(s.counts.linksGenerated, 1);
    assert.match(shopee.calls.shortLinks[0].query, /subIds: \["radar","xy"\]/);

    const cat = env.DATA.json(KEYS.catalog);
    assert.equal(cat.products[0].id, "u1");
    assert.match(cat.products[0].affiliateUrl, /^https:\/\/s\.shopee\.vn\/gen/);
    assert.ok(cat.products.slice(1).every((p) => p.linkSource === "api" && p.affiliateUrl.startsWith("https://s.shopee.vn/off")));
    assert.equal(cat.products[1].name, "Sản phẩm chung", "xếp theo lượt bán");

    // Lần chạy sau: link đã có trong cache → không gọi generateShortLink nữa
    await runJob(env, { fetchImpl: shopee.fetchImpl });
    assert.equal(shopee.calls.shortLinks.length, 1);
  });

  test("Shopee lỗi → giữ dữ liệu lần trước, báo lỗi", async () => {
    const ok = fakeShopee();
    const env = makeEnv({ SHOPEE_APP_ID: ok.appId, SHOPEE_SECRET: ok.secret, SHOPEE_QUERIES: '[{"cat":"Làm đẹp","keyword":"son"}]' });
    await runJob(env, { fetchImpl: ok.fetchImpl, now: Date.parse("2026-12-10T23:00:00Z") });
    const bad = fakeShopee({ fail: true });
    const s = await runJob(env, { fetchImpl: bad.fetchImpl, now: Date.parse("2026-12-12T23:00:00Z") });
    assert.equal(s.ok, false);
    assert.equal(s.fresh, false);
    assert.match(s.errors[0], /Rate limit/);
    const cat = env.DATA.json(KEYS.catalog);
    assert.equal(cat.meta.source, "shopee-api");
    assert.equal(cat.products.length, 3);
    assert.equal(cat.meta.stale, true);
  });

  test("giới hạn số link tự sinh mỗi lần chạy", async () => {
    const shopee = fakeShopee();
    const env = makeEnv({
      SHOPEE_APP_ID: shopee.appId,
      SHOPEE_SECRET: shopee.secret,
      SHOPEE_QUERIES: '[{"cat":"Làm đẹp","keyword":"son"}]',
      MAX_SHORTLINKS_PER_RUN: "2",
    });
    const products = [1, 2, 3, 4, 5].map((i) => ({ id: "u" + i, name: "P" + i, cat: "Làm đẹp", price: 1, productUrl: `https://shopee.vn/product/9/${i}`, source: "manual" }));
    await env.DATA.put(KEYS.overrides, JSON.stringify({ links: {}, hidden: [], products }));
    const s = await runJob(env, { fetchImpl: shopee.fetchImpl });
    assert.equal(s.counts.linksGenerated, 2);
    assert.match(s.notes.join(" "), /Còn 3 link/);
    await runJob(env, { fetchImpl: shopee.fetchImpl });
    await runJob(env, { fetchImpl: shopee.fetchImpl });
    assert.equal(shopee.calls.shortLinks.length, 5);
    assert.equal(env.DATA.json(KEYS.catalog).meta.linked, 8); // 5 tay + 3 từ API
  });
});

describe("HTTP API", () => {
  const call = (env, method, path, { token, body } = {}) => {
    const headers = { "content-type": "application/json" };
    if (token) headers.authorization = "Bearer " + token;
    const req = new Request("https://radar.example" + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return worker.fetch(req, { ...env, ASSETS: { fetch: () => new Response("asset") } });
  };

  let env;
  beforeEach(() => {
    env = makeEnv();
  });
  // Đã có sẵn 18 sản phẩm m1…m18 lấy từ Shopee API (để thử ẩn / gắn link / gắn ảnh sản phẩm tự động)
  const withApiProducts = () => env.DATA.store.set(KEYS.sources, { value: JSON.stringify(apiSources()), options: {} });

  test("GET /api/products trước lần chạy đầu → danh sách trống, không lỗi", async () => {
    const res = await call(env, "GET", "/api/products");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.products.length, 0);
    assert.equal(env.DATA.puts.length, 0, "không ghi KV khi chỉ đọc");
  });

  test("catalog cũ (ghép trước khi deploy) → tự ghép lại theo nhãn mới, chỉ ghi 1 lần", async () => {
    const overrides = { products: [{ id: "u1", name: "Áo thun", cat: "Thời trang", price: 99000, sold: 5, affiliateUrl: "https://s.shopee.vn/a", source: "manual", addedAt: "2026-12-12T03:00:00Z" }] };
    env.DATA.store.set(KEYS.overrides, { value: JSON.stringify(overrides), options: {} });
    const old = { version: 1, meta: { source: "manual", kicker: "Bạn chưa biết mua gì? để chúng tôi gợi ý nhé ^^", periodText: "ghi nhận ngày 12/12/2026" }, products: [] };
    env.DATA.store.set(KEYS.catalog, { value: JSON.stringify(old), options: {} });

    let d = await (await call(env, "GET", "/api/products")).json();
    assert.equal(d.meta.kicker, "Bạn chưa biết mua gì? để chúng tôi gợi ý nhé ^^");
    assert.equal(d.meta.periodText, "");
    assert.deepEqual(d.products.map((p) => p.id), ["u1"]);
    assert.equal(env.DATA.puts.filter((p) => p.key === KEYS.catalog).length, 1);

    d = await (await call(env, "GET", "/api/products")).json();
    assert.equal(env.DATA.puts.filter((p) => p.key === KEYS.catalog).length, 1, "lần đọc sau không ghi nữa");
    const res = await call(env, "GET", "/api/products");
    assert.equal(await res.text(), env.DATA.store.get(KEYS.catalog).value, "catalog đúng phiên bản → gửi nguyên văn, không parse lại");
    assert.equal(res.headers.get("cache-control"), "public, max-age=60");
    assert.match(res.headers.get("content-type"), /application\/json/);
  });

  test("API quản trị từ chối khi sai/thiếu mã", async () => {
    assert.equal((await call(env, "GET", "/api/admin/status")).status, 401);
    assert.equal((await call(env, "GET", "/api/admin/status", { token: "sai" })).status, 401);
    assert.equal((await call(makeEnv({ ADMIN_TOKEN: "" }), "GET", "/api/admin/status", { token: "x" })).status, 503);
    assert.equal((await call(env, "GET", "/api/admin/status", { token: "admin-secret" })).status, 200);
  });

  test("gắn link tay, ẩn sản phẩm nguồn, thêm sản phẩm TikTok", async () => {
    const t = { token: "admin-secret" };
    withApiProducts();

    let res = await call(env, "PUT", "/api/admin/links", { ...t, body: { id: "m1", url: "https://s.shopee.vn/mine" } });
    let d = await res.json();
    assert.equal(res.status, 200);
    assert.equal(d.catalog.products.find((p) => p.id === "m1").affiliateUrl, "https://s.shopee.vn/mine");

    res = await call(env, "PUT", "/api/admin/links", { ...t, body: { id: "m1", url: "javascript:alert(1)" } });
    assert.equal(res.status, 400);

    d = await (await call(env, "DELETE", "/api/admin/products/m2", t)).json();
    assert.equal(d.action, "hidden");
    assert.ok(!d.catalog.products.some((p) => p.id === "m2"));

    res = await call(env, "POST", "/api/admin/products", {
      ...t,
      body: { name: "Bộ đồ ngủ", platform: "tiktok", cat: "Thời trang", price: 150000, link: "https://vt.tiktok.com/abc/" },
    });
    d = await res.json();
    assert.equal(res.status, 201);
    const added = d.catalog.products.find((p) => p.id === d.id);
    assert.equal(added.platform, "tiktok");
    assert.equal(added.affiliateUrl, "https://vt.tiktok.com/abc/");

    // Job chạy lại (chưa có key → không còn sản phẩm tự động) vẫn giữ các chỉnh tay
    await call(env, "POST", "/api/admin/run", t);
    const cat = env.DATA.json(KEYS.catalog);
    assert.deepEqual(cat.products.map((p) => p.id), [d.id]);
    assert.equal(cat.meta.source, "manual");
    const ov = env.DATA.json(KEYS.overrides);
    assert.equal(ov.links.m1, "https://s.shopee.vn/mine");
    assert.deepEqual(ov.hidden, ["m2"]);

    d = await (await call(env, "POST", "/api/admin/unhide", t)).json();
    assert.equal(d.unhidden, 1);
  });

  test("xóa nhiều sản phẩm 1 lần: nhập tay xóa hẳn, tự động thì ẩn; 1 lượt ghi overrides; khôi phục được", async () => {
    const t = { token: "admin-secret" };
    withApiProducts();
    // Trang chưa nhập gì: xóa 2 sản phẩm tự động
    let d = await (await call(env, "POST", "/api/admin/products/delete", { ...t, body: { ids: ["m1", "m2", "m1"] } })).json();
    assert.deepEqual([d.deleted, d.hidden], [0, 2]);
    assert.equal(d.catalog.products.length, 16);

    await call(env, "POST", "/api/admin/import", { ...t, body: { text: "Áo A | 1000 | https://s.shopee.vn/a\nÁo B | 2000 | https://s.shopee.vn/b\nÁo C | 3000 | https://s.shopee.vn/c" } });
    const ids = env.DATA.json(KEYS.overrides).products.map((p) => p.id);
    await call(env, "PUT", "/api/admin/category", { ...t, body: { id: ids[0], cat: "Làm đẹp" } });

    const putsBefore = env.DATA.puts.filter((p) => p.key === KEYS.overrides).length;
    d = await (await call(env, "POST", "/api/admin/products/delete", { ...t, body: { ids: [ids[0], ids[1], "m3"] } })).json();
    assert.deepEqual([d.deleted, d.hidden], [2, 1]);
    assert.equal(d.catalog.products[0].id, ids[2]); // sản phẩm tay đứng đầu, sau đó 15 sản phẩm tự động còn lại
    assert.equal(d.catalog.products.length, 16);
    assert.equal(env.DATA.puts.filter((p) => p.key === KEYS.overrides).length - putsBefore, 1);
    const ov = env.DATA.json(KEYS.overrides);
    assert.equal(ov.products.length, 1);
    assert.deepEqual(ov.hidden, ["m1", "m2", "m3"]);
    assert.ok(!(ids[0] in ov.cats), "xóa luôn danh mục sửa tay của sản phẩm đã xóa");

    // Xóa nốt sản phẩm tay cuối cùng → còn 15 sản phẩm tự động (trừ 3 đã xóa)
    d = await (await call(env, "POST", "/api/admin/products/delete", { ...t, body: { ids: [ids[2]] } })).json();
    assert.equal(d.catalog.products.length, 15);
    assert.equal(d.catalog.meta.source, "shopee-api");

    d = await (await call(env, "POST", "/api/admin/unhide", t)).json();
    assert.equal(d.unhidden, 3);
    assert.equal(d.catalog.products.length, 18);

    assert.equal((await call(env, "POST", "/api/admin/products/delete", { ...t, body: { ids: [] } })).status, 400);
    assert.equal((await call(env, "POST", "/api/admin/products/delete", { body: { ids: ["m1"] } })).status, 401);
  });

  test("gắn ảnh: sản phẩm nhập tay lưu vào sản phẩm, sản phẩm tự động lưu override; nhập lại không mất ảnh; xóa thì dọn", async () => {
    const t = { token: "admin-secret" };
    const img = "https://down-vn.img.susercontent.com/file/abc";
    withApiProducts();
    // Sản phẩm tự động (trang chưa nhập gì)
    let d = await (await call(env, "PUT", "/api/admin/image", { ...t, body: { id: "m3", url: img } })).json();
    assert.equal(d.catalog.products.find((p) => p.id === "m3").imageUrl, img);
    assert.equal(env.DATA.json(KEYS.overrides).images.m3, img);

    await call(env, "POST", "/api/admin/import", { ...t, body: { text: "Ốp lưng | 28900 | https://s.shopee.vn/a | https://shopee.vn/product/89827191/24995347301" } });
    const id = "sp-89827191-24995347301";
    d = await (await call(env, "PUT", "/api/admin/image", { ...t, body: { id, url: img + "2" } })).json();
    assert.equal(d.catalog.products.find((p) => p.id === id).imageUrl, img + "2");
    assert.equal(env.DATA.json(KEYS.overrides).products[0].imageUrl, img + "2");

    // Nhập lại file (không có cột ảnh) → giữ ảnh đã gắn
    d = await (await call(env, "POST", "/api/admin/import", { ...t, body: { text: "Ốp lưng mới | 27900 | https://s.shopee.vn/a | https://shopee.vn/product/89827191/24995347301" } })).json();
    assert.equal(d.catalog.products.find((p) => p.id === id).imageUrl, img + "2");

    const bad = await call(env, "PUT", "/api/admin/image", { ...t, body: { id, url: "javascript:alert(1)" } });
    assert.equal(bad.status, 400);

    d = await (await call(env, "PUT", "/api/admin/image", { ...t, body: { id, url: "" } })).json();
    assert.equal(d.catalog.products.find((p) => p.id === id).imageUrl, "");

    await call(env, "POST", "/api/admin/products/delete", { ...t, body: { ids: ["m3"] } });
    assert.ok(!("m3" in env.DATA.json(KEYS.overrides).images));
  });

  test("dán link shopee.vn thường khi có key → tự đổi sang link affiliate", async () => {
    const shopee = fakeShopee();
    globalThis.fetch = shopee.fetchImpl;
    env = makeEnv({ SHOPEE_APP_ID: shopee.appId, SHOPEE_SECRET: shopee.secret, SHOPEE_QUERIES: '[{"cat":"Làm đẹp","keyword":"son"}]' });
    const res = await call(env, "POST", "/api/admin/products", {
      token: "admin-secret",
      body: { name: "Kem", platform: "shopee", cat: "Làm đẹp", price: 1, link: "https://shopee.vn/Kem-i.1.2" },
    });
    const d = await res.json();
    assert.equal(d.converted, true);
    assert.match(d.url, /^https:\/\/s\.shopee\.vn\/gen/);
  });

  test("dán link shopee.vn thường khi chưa có key → lưu kèm cảnh báo", async () => {
    withApiProducts();
    const res = await call(env, "PUT", "/api/admin/links", { token: "admin-secret", body: { id: "m3", url: "https://shopee.vn/product/1/2" } });
    const d = await res.json();
    assert.equal(d.converted, false);
    assert.match(d.warning, /chưa phải link affiliate/);
  });

  test("lịch sử theo ngày + route lạ", async () => {
    await runJob(env, { now: Date.parse("2026-12-11T23:00:00Z") });
    assert.equal((await call(env, "GET", "/api/products?date=2026-12-12")).status, 200);
    assert.equal((await call(env, "GET", "/api/products?date=2026-12-01")).status, 404);
    assert.equal((await call(env, "GET", "/api/products?date=abc")).status, 400);
    assert.equal((await call(env, "GET", "/api/nope")).status, 404);
    assert.equal(await (await call(env, "GET", "/")).text(), "asset");
  });
});
