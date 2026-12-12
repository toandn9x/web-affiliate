import assert from "node:assert/strict";
import { describe, test } from "node:test";
import worker from "../src/index.js";
import { runImageJob, IMAGE_RETRY_MS } from "../src/images.js";
import { runJob } from "../src/job.js";
import { KEYS } from "../src/util.js";
import { fakeShopee, makeEnv } from "./fakes.mjs";

const NOW = Date.parse("2026-12-12T05:30:00Z");
const product = (id, sold, extra = {}) => ({
  id, name: "SP " + id, cat: "Điện tử & Phụ kiện", price: 10000, sold, affiliateUrl: "https://s.shopee.vn/" + id, source: "manual", ...extra,
});

function setup(envExtra = {}, products) {
  const shopee = fakeShopee();
  const env = makeEnv({ SHOPEE_APP_ID: shopee.appId, SHOPEE_SECRET: shopee.secret, ...envExtra });
  const overrides = {
    links: {}, cats: {}, images: {}, hidden: [],
    products: products || [
      product("sp-1-111", 50),
      product("sp-1-222", 900), // bán chạy nhất → tìm trước
      product("sp-2-330", 10), // API không có sản phẩm này
      product("sp-3-444", 5, { imageUrl: "https://own/img.jpg" }), // đã có ảnh → bỏ qua
      product("x1abc", 1), // không có mã Shopee → bỏ qua
    ],
  };
  env.DATA.store.set(KEYS.overrides, { value: JSON.stringify(overrides), options: {} });
  return { env, shopee };
}

describe("Job tìm ảnh qua Open API", () => {
  test("chưa có key → bỏ qua, không ghi KV", async () => {
    const env = makeEnv();
    const r = await runImageJob(env, { now: NOW });
    assert.match(r.skipped, /Chưa có key/);
    assert.equal(env.DATA.puts.length, 0);
  });

  test("tìm ảnh bán chạy trước, ghi imagecache + catalog; không ghi đè overrides", async () => {
    const { env, shopee } = setup();
    const r = await runImageJob(env, { fetchImpl: shopee.fetchImpl, now: NOW });
    assert.deepEqual([r.added, r.missing, r.failed, r.requests], [2, 1, 0, 3]);
    // Gửi 4 request song song nên thứ tự tới server không cố định — thứ tự ưu tiên kiểm ở test giới hạn bên dưới
    assert.deepEqual([...shopee.calls.items].sort(), ["111", "222", "330"]);
    assert.equal(shopee.calls.badSignature, 0);
    const cache = env.DATA.json(KEYS.imageCache);
    assert.deepEqual(Object.keys(cache.found).sort(), ["sp-1-111", "sp-1-222"]);
    assert.ok(cache.miss["sp-2-330"]);
    assert.equal(cache.lastRun.added, 2);
    assert.ok(!env.DATA.puts.some((p) => p.key === KEYS.overrides), "job ảnh không ghi overrides");

    const cat = env.DATA.json(KEYS.catalog);
    const img = Object.fromEntries(cat.products.map((p) => [p.id, p.imageUrl]));
    assert.equal(img["sp-1-222"], "https://cf.shopee.vn/file/img222");
    assert.equal(img["sp-3-444"], "https://own/img.jpg");
    assert.equal(img["sp-2-330"], "");

    // Chạy lại ngay: không còn gì để làm → không gọi API, không ghi KV
    const puts = env.DATA.puts.length;
    const again = await runImageJob(env, { fetchImpl: shopee.fetchImpl, now: NOW + 3600e3 });
    assert.equal(again.requests, 0);
    assert.equal(env.DATA.puts.length, puts);
    // 7 ngày sau thử lại sản phẩm API chưa có
    const later = await runImageJob(env, { fetchImpl: shopee.fetchImpl, now: NOW + IMAGE_RETRY_MS + 1 });
    assert.equal(later.requests, 1);
  });

  test("giới hạn số ảnh mỗi lượt", async () => {
    const { env, shopee } = setup({ MAX_IMAGES_PER_RUN: "1" });
    const r = await runImageJob(env, { fetchImpl: shopee.fetchImpl, now: NOW });
    assert.deepEqual([r.requests, r.pending], [1, 2]);
    assert.deepEqual(shopee.calls.items, ["222"], "chỉ được 1 lượt → tìm sản phẩm bán chạy nhất trước");
  });

  test("cả lượt đều lỗi → nghỉ 6 giờ, không gọi API liên tục", async () => {
    const bad = fakeShopee({ fail: true });
    let calls = 0;
    const fetchImpl = (...a) => (calls++, bad.fetchImpl(...a));
    const { env } = setup({ SHOPEE_APP_ID: bad.appId, SHOPEE_SECRET: bad.secret });
    const r = await runImageJob(env, { fetchImpl, now: NOW });
    assert.equal(r.failed, 3);
    assert.match(r.errors[0], /Rate limit/);
    assert.ok(env.DATA.json(KEYS.imageCache).pauseUntil);
    const paused = await runImageJob(env, { fetchImpl, now: NOW + 3600e3 });
    assert.equal(paused.paused, true);
    assert.equal(calls, 3, "đang nghỉ thì không gọi thêm");
    const resumed = await runImageJob(env, { fetchImpl, now: NOW + 7 * 3600e3 });
    assert.equal(resumed.requests, 3, "hết 6 giờ thì thử lại");
  });

  test("ảnh gắn tay luôn thắng ảnh tìm qua API", async () => {
    const { env, shopee } = setup();
    await runImageJob(env, { fetchImpl: shopee.fetchImpl, now: NOW });
    const res = await worker.fetch(
      new Request("https://radar.example/api/admin/image", {
        method: "PUT",
        headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
        body: JSON.stringify({ id: "sp-1-222", url: "https://tay/anh.jpg" }),
      }),
      { ...env, ASSETS: { fetch: () => new Response("") } },
    );
    const d = await res.json();
    assert.equal(d.catalog.products.find((p) => p.id === "sp-1-222").imageUrl, "https://tay/anh.jpg");
  });

  test("job hằng ngày dùng phần ngân sách request còn dư để tìm ảnh", async () => {
    const { env, shopee } = setup({ SHOPEE_QUERIES: '[{"cat":"Làm đẹp","keyword":"son"}]' });
    const status = await runJob(env, { fetchImpl: shopee.fetchImpl, now: NOW });
    assert.equal(status.counts.imagesFound, 2);
    assert.ok(status.counts.requests <= 45);
    const cat = env.DATA.json(KEYS.catalog);
    assert.equal(cat.products.find((p) => p.id === "sp-1-111").imageUrl, "https://cf.shopee.vn/file/img111");
  });

  test("cron phút 30 chạy job ảnh, không chạy job tổng hợp", async () => {
    const env = makeEnv(); // không có key → job ảnh bỏ qua, không ghi gì
    await worker.scheduled({ cron: "30 * * * *", scheduledTime: NOW }, env);
    assert.equal(env.DATA.puts.length, 0);
    await worker.scheduled({ cron: "0 23 * * *", scheduledTime: NOW }, env);
    assert.ok(env.DATA.puts.some((p) => p.key === KEYS.catalog), "cron 06:00 vẫn chạy job tổng hợp");
  });
});

describe("PUT /api/admin/images (gắn nhiều ảnh)", () => {
  test("gắn hàng loạt trong 1 lần ghi overrides, bỏ link hỏng", async () => {
    const env = makeEnv();
    const overrides = { links: {}, cats: {}, images: {}, hidden: [], products: [product("sp-1-111", 5), product("sp-1-222", 3)] };
    env.DATA.store.set(KEYS.overrides, { value: JSON.stringify(overrides), options: {} });
    const res = await worker.fetch(
      new Request("https://radar.example/api/admin/images", {
        method: "PUT",
        headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
        body: JSON.stringify({ items: [
          { id: "sp-1-111", url: "https://down-vn.img.susercontent.com/file/a" },
          { id: "sp-1-222", url: "javascript:alert(1)" },
          { id: "m1", url: "https://down-vn.img.susercontent.com/file/m" },
        ] }),
      }),
      { ...env, ASSETS: { fetch: () => new Response("") } },
    );
    const d = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual([d.applied, d.invalid], [2, 1]);
    assert.equal(env.DATA.puts.filter((p) => p.key === KEYS.overrides).length, 1);
    const ov = env.DATA.json(KEYS.overrides);
    assert.equal(ov.products[0].imageUrl, "https://down-vn.img.susercontent.com/file/a");
    assert.equal(ov.images.m1, "https://down-vn.img.susercontent.com/file/m");
  });
});
