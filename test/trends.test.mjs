// Mục trang chủ tính từ các lần nhập file: tăng nhanh / vừa giảm giá / mới thêm / bán chạy nhất
import { test, describe } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { assemble } from "../src/catalog.js";
import { HIST_MAX, buildSections, latestDayOf, recordSnapshot, trendOf, vnDay } from "../src/trends.js";
import { KEYS } from "../src/util.js";
import { apiSources, makeEnv } from "./fakes.mjs";

const D = 20000; // một ngày bất kỳ (số ngày)

describe("Ghi nhận giá & đã bán", () => {
  test("cùng ngày thì thay, ngày mới thì nối, giữ tối đa HIST_MAX, không ghi lùi ngày, bỏ khi không có số", () => {
    const p = { price: 100, sold: 10 };
    assert.equal(recordSnapshot(p, D), true);
    p.price = 90; p.sold = 12;
    recordSnapshot(p, D);
    assert.deepEqual(p.h, [[D, 90, 12]]);
    p.sold = 20;
    recordSnapshot(p, D + 1);
    assert.deepEqual(p.h, [[D, 90, 12], [D + 1, 90, 20]]);
    assert.equal(recordSnapshot(p, D - 5), false, "không ghi lùi ngày");
    for (let i = 2; i < 20; i++) recordSnapshot(p, D + i);
    assert.equal(p.h.length, HIST_MAX);
    assert.equal(p.h[p.h.length - 1][0], D + 19);
    assert.equal(recordSnapshot({ price: 0, sold: 0 }, D), false);
  });

  test("vnDay theo giờ Việt Nam (23:30 UTC đã là ngày hôm sau)", () => {
    assert.equal(vnDay(Date.parse("2026-12-12T23:30:00Z")) - vnDay(Date.parse("2026-12-12T12:00:00Z")), 1);
  });
});

describe("Tăng/giảm của 1 sản phẩm", () => {
  test("tăng nhanh = đã bán tăng so với lần cũ nhất trong 7 ngày", () => {
    assert.deepEqual(trendOf([[D, 100, 50], [D + 2, 100, 80], [D + 3, 100, 110]], D + 3), { gain: 60, gainDays: 3 });
    // lần quá 7 ngày không tính làm mốc
    assert.deepEqual(trendOf([[D, 100, 0], [D + 8, 100, 500], [D + 9, 100, 520]], D + 9), { gain: 20, gainDays: 1 });
  });

  test("giảm giá = thấp hơn giá cao nhất trong 7 ngày, ≥3% và ≤90%", () => {
    assert.deepEqual(trendOf([[D, 120000, 5], [D + 1, 100000, 5]], D + 1), { dropFrom: 120000, dropPct: 17 });
    // vẫn đang giảm ở lần nhập sau (giá giữ nguyên) → vẫn còn trong mục
    assert.deepEqual(trendOf([[D, 120000, 5], [D + 1, 100000, 5], [D + 2, 100000, 5]], D + 2), { dropFrom: 120000, dropPct: 17 });
    assert.deepEqual(trendOf([[D, 100000, 5], [D + 1, 98000, 5]], D + 1), {}, "2% là dao động");
    assert.deepEqual(trendOf([[D, 100000, 5], [D + 1, 5000, 5]], D + 1), {}, "95% là lỗi số liệu");
    assert.deepEqual(trendOf([[D, 100000, 5], [D + 1, 120000, 5]], D + 1), {}, "tăng giá không tính");
  });

  test("chưa đủ dữ liệu hoặc số liệu cũ → không xét", () => {
    assert.deepEqual(trendOf([[D, 100, 5]], D), {});
    assert.deepEqual(trendOf(undefined, D), {});
    assert.deepEqual(trendOf([[D, 120, 5], [D + 1, 100, 9]], D + 10), {}, "sản phẩm lâu không có trong file");
  });
});

describe("Mục trang chủ", () => {
  const iso = (day) => new Date(day * 86400000 + 3 * 3600 * 1000).toISOString(); // 10:00 giờ VN của ngày đó
  const mk = (id, h, addedDay) => ({ id, name: "SP " + id, source: "manual", price: h[h.length - 1][1], sold: h[h.length - 1][2], h, addedAt: iso(addedDay) });

  test("xếp tăng nhanh theo số bán thêm/ngày, giảm giá theo %, mới thêm = thêm trong ngày nhập gần nhất", () => {
    const manual = [
      mk("a", [[D, 100, 100], [D + 2, 100, 300]], D), // +100/ngày
      mk("b", [[D + 1, 100, 100], [D + 2, 100, 250]], D), // +150/ngày
      mk("c", [[D, 200, 10], [D + 2, 150, 10]], D), // giảm 25%
      mk("d", [[D + 1, 200, 10], [D + 2, 180, 12]], D), // giảm 10%, +2
      mk("e", [[D + 2, 50, 1]], D + 2), // mới
    ];
    const pub = new Map(manual.map((p) => [p.id, { id: p.id, sold: p.sold, price: p.price }]));
    assert.equal(latestDayOf(manual), D + 2);
    const s = buildSections(manual, pub);
    assert.deepEqual(s.hot, ["b", "a", "d"]);
    assert.deepEqual(s.drop, ["c", "d"]);
    assert.deepEqual(s.fresh, ["e"]);
    assert.equal(pub.get("c").dropPct, 25);
    assert.equal(pub.get("c").dropFrom, 200);
    assert.equal(pub.get("b").gain, 150);
    assert.equal(pub.get("e").isNew, true);
  });

  test("lần nhập đầu tiên (mọi sản phẩm cùng ngày) → không có mục Mới thêm; sản phẩm ẩn bị bỏ", () => {
    const manual = [mk("a", [[D, 100, 1]], D), mk("b", [[D, 100, 2]], D)];
    const s = buildSections(manual, new Map([["a", { id: "a", sold: 1 }]]));
    assert.deepEqual(s, { hot: [], drop: [], fresh: [] });
  });

  test("assemble: chỉ có dữ liệu tự động (chưa có lịch sử nhập) → chỉ có mục bán chạy nhất; không lộ lịch sử h ra ngoài", () => {
    const c = assemble({ sources: apiSources(), overrides: null });
    assert.deepEqual([c.sections.hot, c.sections.drop, c.sections.fresh], [[], [], []]);
    assert.equal(c.sections.top.length, 12);
    const m = assemble({ sources: apiSources(), overrides: { products: [mk("x", [[D, 100, 1], [D + 1, 80, 9]], D)] } });
    assert.equal(m.products[0].h, undefined);
    assert.equal(m.products[0].dropPct, 20);
    assert.deepEqual(m.sections.hot, ["x"]);
  });
});

describe("Nhập file 2 ngày liên tiếp → trang chủ có mục mới", () => {
  const call = (env, method, path, body) =>
    worker.fetch(new Request("https://radar.example" + path, {
      method, headers: { authorization: "Bearer admin-secret", "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    }), { ...env, ASSETS: { fetch: () => new Response("asset") } });
  const csv = (rows) => ["Item Id,Item Name,Price,Sales,Shop Name,Product Link,Offer Link",
    ...rows.map(([item, name, price, sold]) => `${item},${name},${price},${sold},Shop A,https://shopee.vn/x-i.111.${item},https://s.shopee.vn/o${item}`)].join("\n");

  test("hôm qua nhập 3 sản phẩm, hôm nay nhập lại (giá/đã bán đổi) + 1 sản phẩm mới", async () => {
    const env = makeEnv();
    let r = await (await call(env, "POST", "/api/admin/import", { text: csv([[1, "Kem chống nắng Bioré", 150000, 1000], [2, "Áo thun cotton nam", 99000, 500], [3, "Nồi chiên không dầu 5L", 1200000, 80]]) })).json();
    assert.equal(r.added, 3);
    assert.equal(r.snapshots, 3);
    assert.deepEqual(r.sections, { hot: 0, drop: 0, fresh: 0 });

    // Lùi dữ liệu đã lưu về "hôm qua" (như thể lần nhập trên diễn ra ngày trước)
    const ov = env.DATA.json(KEYS.overrides);
    for (const p of ov.products) { p.h = p.h.map(([d, pr, s]) => [d - 1, pr, s]); p.addedAt = new Date(Date.parse(p.addedAt) - 86400000).toISOString(); }
    env.DATA.store.set(KEYS.overrides, { value: JSON.stringify(ov), options: {} });

    r = await (await call(env, "POST", "/api/admin/import", { text: csv([[1, "Kem chống nắng Bioré", 120000, 1300], [2, "Áo thun cotton nam", 99000, 520], [3, "Nồi chiên không dầu 5L", 1200000, 80], [4, "Bàn phím cơ AULA", 650000, 10]]) })).json();
    assert.equal(r.added, 1);
    assert.equal(r.updated, 3);
    assert.deepEqual(r.sections, { hot: 2, drop: 1, fresh: 1 });

    const pub = await (await call(env, "GET", "/api/products")).json();
    assert.deepEqual(pub.sections.hot, ["sp-111-1", "sp-111-2"]);
    assert.deepEqual(pub.sections.drop, ["sp-111-1"]);
    assert.deepEqual(pub.sections.fresh, ["sp-111-4"]);
    const kem = pub.products.find((p) => p.id === "sp-111-1");
    assert.deepEqual([kem.gain, kem.gainDays, kem.dropFrom, kem.dropPct], [300, 1, 150000, 20]);
    assert.equal(kem.h, undefined, "lịch sử không lộ ra trang công khai");
  });
});
