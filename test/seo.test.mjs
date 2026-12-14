import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import worker from "../src/index.js";
import { categoryPaths, productPath, slugify } from "../src/slug.js";
import { shorten } from "../src/seo.js";
import { KEYS } from "../src/util.js";
import { makeEnv } from "./fakes.mjs";

const TEMPLATE = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const EVIL = 'Kem </script><img src=x onerror=alert(1)> $& "đặc biệt"';

function envWith(products, vars = {}) {
  const env = makeEnv(vars);
  env.DATA.store.set(KEYS.overrides, { value: JSON.stringify({ products }), options: {} });
  // Mỗi env một đối tượng ASSETS riêng → mẫu trang không bị nhớ lẫn giữa các test
  env.ASSETS = { fetch: async () => new Response(TEMPLATE, { headers: { "content-type": "text/html" } }) };
  return env;
}
const call = (env, path, method = "GET") => worker.fetch(new Request("https://x" + path, { method, redirect: "manual" }), env);
const P = (id, name, cat, sold, price = 100000, extra = {}) => ({
  id, name, cat, sold, price, source: "manual", affiliateUrl: "https://s.shopee.vn/" + id,
  imageUrl: "https://down-vn.img.susercontent.com/file/" + id, addedAt: "2026-12-01T00:00:00Z", ...extra,
});
const PRODUCTS = [
  P("sp-1-11", "Kính cường lực iPhone 21D Trong Suốt", "Điện tử & Phụ kiện", 3000000, 21900, { brand: "SHIN CASE" }),
  P("sp-1-12", "Ốp lưng iPhone chống sốc", "Điện tử & Phụ kiện", 500000, 45000),
  P("sp-2-21", "Serum Torriden DIVE IN 50ml", "Làm đẹp", 300000, 334000),
  P("sp-2-22", EVIL, "Làm đẹp", 1000, 99000),
  P("sp-2-23", "Kem chống nắng Bioré 50g", "Làm đẹp", 200000, 119000),
  P("u1abc", "Áo thun nam cotton", "Thời trang", 90000, 99000),
  P("u2abc", "Món đồ lạ", "Khác", 10, 5000),
];
const between = (html, start, end) => { const i = html.indexOf(start); return i < 0 ? null : html.slice(i + start.length, html.indexOf(end, i + start.length)); };

describe("slug", () => {
  test("tiếng Việt → chữ không dấu", () => {
    assert.equal(slugify("Kính Cường Lực iPhone 21D — Trong Suốt!"), "kinh-cuong-luc-iphone-21d-trong-suot");
    assert.equal(slugify("Bách hóa/FMCG"), "bach-hoa-fmcg");
    assert.equal(slugify("Điện tử & Phụ kiện"), "dien-tu-phu-kien");
    assert.equal(slugify("Đồ Đạc Đẹp"), "do-dac-dep");
    assert.equal(slugify("!!!"), "");
  });
  test("tên dài cắt ở ranh giới từ", () => {
    const s = slugify("Bộ 2 miếng dán cường lực full màn hình chống nhìn trộm cho iPhone 15 Pro Max chính hãng giá rẻ nhất thị trường");
    assert.ok(s.length <= 80 && !s.endsWith("-") && !/-[a-z]?$/.test(s.slice(-2)), s);
  });
  test("đường dẫn sản phẩm & danh mục (trùng chữ không dấu thì thêm -2)", () => {
    assert.equal(productPath({ id: "sp-1-2", name: "Áo polo" }), "/san-pham/ao-polo.sp-1-2");
    assert.equal(productPath({ id: "x1", name: "!!!" }), "/san-pham/san-pham.x1");
    assert.deepEqual(categoryPaths(["Làm đẹp", "Lam dep", "Khác"]), { "Làm đẹp": "/danh-muc/lam-dep", "Lam dep": "/danh-muc/lam-dep-2", "Khác": "/danh-muc/khac" });
  });
  test("cắt chữ có dấu …", () => {
    assert.equal(shorten("một hai ba bốn năm sáu", 12), "một hai ba…");
    assert.equal(shorten("ngắn", 12), "ngắn");
  });
});

describe("trang cho Google", () => {
  test("catalog có path từng sản phẩm và catPaths", async () => {
    const d = await (await call(envWith(PRODUCTS), "/api/products")).json();
    assert.equal(d.version, 6);
    assert.equal(d.products.find((p) => p.id === "sp-1-11").path, "/san-pham/kinh-cuong-luc-iphone-21d-trong-suot.sp-1-11");
    assert.equal(d.meta.catPaths["Điện tử & Phụ kiện"], "/danh-muc/dien-tu-phu-kien");
  });

  test("trang chủ: tiêu đề, mô tả, canonical, dữ liệu cấu trúc, bảng xếp hạng, danh sách nhúng sẵn", async () => {
    const res = await call(envWith(PRODUCTS), "/");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    const html = await res.text();
    assert.ok(!html.includes("<!--seo:"), "đã thay hết chỗ đánh dấu");
    assert.match(html, /<title>Sản phẩm bán chạy nhất Shopee, TikTok Shop \| Radar Săn Deal<\/title>/);
    assert.match(html, /<meta name="description" content="7 sản phẩm bán chạy nhất trên Shopee và TikTok Shop thuộc làm đẹp, thời trang và điện tử &amp; phụ kiện\. /, "không liệt kê nhóm Khác");
    assert.match(html, /<link rel="canonical" href="https:\/\/x\/">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/down-vn\.img\.susercontent\.com\/file\/sp-1-11">/);
    const ld = JSON.parse(between(html, '<script type="application/ld+json">', "</script>"));
    assert.equal(ld["@graph"][0]["@type"], "WebSite");
    assert.equal(ld["@graph"][1].itemListElement[0].url, "https://x/san-pham/kinh-cuong-luc-iphone-21d-trong-suot.sp-1-11");
    // Bảng xếp hạng có liên kết tới trang sản phẩm, thứ tự theo số đã bán
    const rank = between(html, '<ol class="ranklist">', "</ol>");
    assert.ok(rank.indexOf("/san-pham/kinh-cuong-luc") < rank.indexOf("/san-pham/op-lung"));
    // Chân trang: liên kết thật tới từng danh mục
    assert.match(html, /<a class="foot-link" href="\/danh-muc\/lam-dep" data-foot-cat="Làm đẹp">Làm đẹp<\/a>/);
    assert.match(html, /<b class="num" id="factTotal">7<\/b>/);
    // Danh sách nhúng sẵn đọc lại được, tên “độc” không thoát ra khỏi thẻ script
    const data = JSON.parse(between(html, '<script id="catalogData" type="application/json">', "</script>"));
    assert.equal(data.products.length, 7);
    assert.ok(data.products.some((p) => p.name === EVIL));
    assert.ok(!html.includes("</script><img"), "không có thẻ lạ chèn được vào trang");
    assert.ok(html.includes("Kem &lt;/script&gt;&lt;img"), "tên được mã hóa trong bảng xếp hạng");
    assert.deepEqual(JSON.parse(between(html, '<script id="pageData" type="application/json">', "</script>")), { cat: "Tất cả" });
  });

  test("trang danh mục: tiêu đề/H1/mô tả riêng, chọn sẵn danh mục", async () => {
    const env = envWith(PRODUCTS, { SITE_URL: "https://radarsandeal.vn/" });
    const res = await call(env, "/danh-muc/lam-dep");
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>Làm đẹp: 3 sản phẩm bán chạy nhất Shopee, TikTok Shop \| Radar Săn Deal<\/title>/);
    assert.match(html, /<h1 id="heroTitle">Sản phẩm <em>Làm đẹp<\/em> bán chạy nhất trên Shopee &amp; TikTok Shop<\/h1>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/radarsandeal\.vn\/danh-muc\/lam-dep">/, "dùng SITE_URL khi có");
    assert.match(html, /<meta name="description" content="Top 3 sản phẩm làm đẹp bán chạy nhất trên Shopee, TikTok Shop: Serum Torriden/);
    assert.match(html, /<p class="lede" id="heroLede">3 sản phẩm làm đẹp bán chạy nhất trên Shopee và TikTok Shop/);
    assert.match(html, /Bảng xếp hạng Làm đẹp: top 3 bán chạy nhất/);
    assert.deepEqual(JSON.parse(between(html, '<script id="pageData" type="application/json">', "</script>")), { cat: "Làm đẹp" });
    const ld = JSON.parse(between(html, '<script type="application/ld+json">', "</script>"));
    assert.equal(ld["@graph"][1]["@type"], "BreadcrumbList");

    assert.equal((await call(env, "/danh-muc/khong-co")).status, 404);
    const slash = await call(env, "/danh-muc/lam-dep/");
    assert.equal(slash.status, 301);
    assert.equal(slash.headers.get("location"), "https://x/danh-muc/lam-dep");
  });

  test("trang sản phẩm: nội dung, liên kết mua, dữ liệu cấu trúc, sản phẩm liên quan", async () => {
    const env = envWith(PRODUCTS, { GOOGLE_SITE_VERIFICATION: "abc123" });
    const path = "/san-pham/serum-torriden-dive-in-50ml.sp-2-21";
    const res = await call(env, path);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>Serum Torriden DIVE IN 50ml – ₫334\.000 \| Radar Săn Deal<\/title>/);
    assert.match(html, /<h1>Serum Torriden DIVE IN 50ml<\/h1>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/x\/san-pham\/serum-torriden-dive-in-50ml\.sp-2-21">/);
    assert.match(html, /<meta name="google-site-verification" content="abc123">/);
    assert.match(html, /<a class="cta" href="https:\/\/s\.shopee\.vn\/sp-2-21" target="_blank" rel="sponsored nofollow noopener">Xem deal trên Shopee ↗<\/a>/);
    assert.match(html, /Hạng <b>#1<\/b> nhóm Làm đẹp/);
    assert.match(html, /Giá cao hơn \d+% so với mức giá giữa của 3 sản phẩm làm đẹp/);
    const ld = JSON.parse(between(html, '<script type="application/ld+json">', "</script>"));
    const product = ld["@graph"].find((x) => x["@type"] === "Product");
    assert.deepEqual(product.offers.price, "334000");
    assert.equal(product.offers.priceCurrency, "VND");
    assert.match(html, /href="\/san-pham\/kem-chong-nang-biore-50g\.sp-2-23"/, "liên kết sản phẩm cùng nhóm");
    assert.match(html, /href="\/danh-muc\/lam-dep"/);

    // Địa chỉ cũ (tên đã đổi) → 301 sang địa chỉ đúng; tên có ký tự đặc biệt được mã hóa
    const moved = await call(env, "/san-pham/ten-cu.sp-2-22");
    assert.equal(moved.status, 301);
    const evilPage = await (await call(env, new URL(moved.headers.get("location")).pathname)).text();
    assert.ok(evilPage.includes("<h1>Kem &lt;/script&gt;&lt;img src=x onerror=alert(1)&gt; $&amp; &quot;đặc biệt&quot;</h1>"));
    assert.ok(!evilPage.includes("<img src=x"));

    const gone = await call(env, "/san-pham/abc.khong-ton-tai");
    assert.equal(gone.status, 404);
    assert.match(await gone.text(), /<meta name="robots" content="noindex">/);
  });

  test("sitemap.xml và robots.txt", async () => {
    const env = envWith(PRODUCTS);
    const sm = await call(env, "/sitemap.xml");
    assert.match(sm.headers.get("content-type"), /application\/xml/);
    const xml = await sm.text();
    assert.match(xml, /<loc>https:\/\/x\/<\/loc>/);
    assert.match(xml, /<loc>https:\/\/x\/danh-muc\/dien-tu-phu-kien<\/loc>/);
    assert.equal((xml.match(/<loc>https:\/\/x\/san-pham\//g) || []).length, 7);
    const robots = await (await call(env, "/robots.txt")).text();
    assert.match(robots, /Disallow: \/admin\//);
    assert.match(robots, /Sitemap: https:\/\/x\/sitemap\.xml/);
  });

  test("HEAD trả về tiêu đề không có nội dung; trang khác vẫn đi tới file tĩnh", async () => {
    const env = envWith(PRODUCTS);
    const head = await call(env, "/", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    env.ASSETS = { fetch: async (req) => new Response("tĩnh:" + new URL(req.url).pathname) };
    assert.equal(await (await call(env, "/admin/")).text(), "tĩnh:/admin/");
  });

  test("chưa có sản phẩm nào → trang chủ vẫn mở được", async () => {
    const res = await call(envWith([]), "/");
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(!html.includes("<!--seo:"));
    assert.match(html, /<b class="num" id="factTotal">0<\/b>/);
  });
});
