import { test, describe } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { parseImport, parseVN } from "../src/importer.js";
import { linkKind } from "../src/links.js";
import { KEYS } from "../src/util.js";
import { makeEnv } from "./fakes.mjs";

describe("parseVN", () => {
  for (const [input, expected] of [
    ["159.000đ", 159000],
    ["₫159,000", 159000],
    ["159000.00", 159000],
    ["1.234.567", 1234567],
    ["1,2k", 1200],
    ["10k+", 10000],
    ["Đã bán 3,4k", 3400],
    ["₫99.000 - ₫129.000", 99000],
    ["1,5tr", 1500000],
    ["", 0],
    ["abc", 0],
  ]) {
    test(`${JSON.stringify(input)} → ${expected}`, () => assert.equal(parseVN(input), expected));
  }
});

describe("parseImport", () => {
  test("CSV xuất từ Batch Get Link (tiêu đề tiếng Anh, có dấu phẩy trong tên)", () => {
    const csv = [
      "Item Id,Item Name,Price,Sales,Shop Name,Commission Rate,Commission,Product Link,Offer Link",
      '10707015149,"Nước tẩy trang Garnier 400ml, 700ml",159000,66850,Garnier Official,7%,11130,https://shopee.vn/Garnier-i.421677475.10707015149,https://s.shopee.vn/AbC123',
      "2,Không có link,1000,1,Shop,1%,1,,",
    ].join("\n");
    const r = parseImport(csv, { defaultCat: "Làm đẹp" });
    assert.equal(r.format, "table");
    assert.equal(r.items.length, 1);
    const p = r.items[0];
    assert.equal(p.id, "sp-421677475-10707015149");
    assert.equal(p.name, "Nước tẩy trang Garnier 400ml, 700ml");
    assert.equal(p.price, 159000);
    assert.equal(p.sold, 66850);
    assert.equal(p.brand, "Garnier Official");
    assert.equal(p.affiliateUrl, "https://s.shopee.vn/AbC123");
    assert.equal(p.productUrl, "https://shopee.vn/Garnier-i.421677475.10707015149");
    assert.equal(p.cat, "Làm đẹp");
    assert.deepEqual(r.skipped, [{ line: 3, reason: "không có link" }]);
  });

  test("đúng định dạng file BatchProductLinks*.csv của Shopee Việt Nam", () => {
    // Cấu trúc y hệt file thật (BOM, giá "58,0k"/"1,6tr", lượt bán "600k+"/"1tr+", tên có dấu phẩy);
    // id và link là dữ liệu giả.
    const csv = "﻿Item Id,Item Name,Price,Sales,Shop Name,Commission Rate,Commission,Product Link,Offer Link\n" +
      '111,"Khăn giấy rút treo tường 1280 tờ, dập vân 4D","58,0k",121,Home Store,"21,5%",₫12.184,https://shopee.vn/product/11/111,https://s.shopee.vn/AAA111\n' +
      "222,Sạc Dự Phòng 30000mAh Kèm 4 Đầu Sạc,\"225,0k\",600k+,Pin Store,\"12,5%\",₫27.000,https://shopee.vn/product/22/222,https://s.shopee.vn/BBB222\n" +
      "333,Bàn phím cơ không dây AKKO 5075B,\"1,6tr\",1tr+,Gear Store,17%,₫80.450,https://shopee.vn/product/33/333,https://s.shopee.vn/CCC333\n";
    const r = parseImport(csv);
    assert.equal(r.format, "table");
    assert.deepEqual(r.skipped, []);
    assert.deepEqual(
      r.items.map((p) => [p.id, p.price, p.sold, p.brand, p.affiliateUrl, p.cat]),
      [
        ["sp-11-111", 58000, 121, "Home Store", "https://s.shopee.vn/AAA111", "Bách hóa/FMCG"],
        ["sp-22-222", 225000, 600000, "Pin Store", "https://s.shopee.vn/BBB222", "Điện tử & Phụ kiện"],
        ["sp-33-333", 1600000, 1000000, "Gear Store", "https://s.shopee.vn/CCC333", "Điện tử & Phụ kiện"],
      ],
    );
    assert.equal(r.items[0].name, "Khăn giấy rút treo tường 1280 tờ, dập vân 4D");
  });

  test("CSV tiếng Việt, chấm phẩy, có BOM, cột danh mục", () => {
    const csv = "﻿Tên sản phẩm;Giá;Đã bán;Danh mục;Link affiliate;Ảnh\r\n" +
      "Áo thun Coolmate;99.000đ;1,2k;Thời trang;https://s.shopee.vn/x1;https://down-vn.img.susercontent.com/file/abc\r\n";
    const r = parseImport(csv, { defaultCat: "Làm đẹp" });
    assert.equal(r.format, "table");
    assert.deepEqual(
      { name: r.items[0].name, price: r.items[0].price, sold: r.items[0].sold, cat: r.items[0].cat, img: r.items[0].imageUrl },
      { name: "Áo thun Coolmate", price: 99000, sold: 1200, cat: "Thời trang", img: "https://down-vn.img.susercontent.com/file/abc" },
    );
  });

  test("dán tự do: nhiều kiểu viết khác nhau", () => {
    const text = [
      "Kem chống nắng Bioré 50g | 119.000đ | https://s.shopee.vn/aaa",
      "Áo polo nam - 158000 - https://s.shopee.vn/bbb",
      "Bộ đồ ngủ lụa\t169000\t2500\thttps://vt.tiktok.com/ZSabc/",
      "Sữa rửa mặt Cetaphil 125.000đ https://s.shopee.vn/ccc",
      "https://shopee.vn/Nuoc-mam-Nam-Ngu-750ml-i.111.222",
      "# dòng chú thích bị bỏ qua",
      "chỉ có chữ không có link",
      "https://s.shopee.vn/onlylink",
      "Nước tẩy trang 400ml https://s.shopee.vn/ddd, ",
    ].join("\n");
    const r = parseImport(text, { defaultCat: "Bách hóa/FMCG" });
    assert.equal(r.format, "lines");
    const by = Object.fromEntries(r.items.map((p) => [p.name, p]));
    assert.equal(by["Kem chống nắng Bioré 50g"].price, 119000);
    assert.equal(by["Áo polo nam"].price, 158000);
    assert.equal(by["Bộ đồ ngủ lụa"].platform, "tiktok");
    assert.equal(by["Bộ đồ ngủ lụa"].sold, 2500);
    assert.equal(by["Sữa rửa mặt Cetaphil"].price, 125000);
    assert.equal(by["Nuoc mam Nam Ngu 750ml"].id, "sp-111-222", "tên lấy từ URL");
    assert.equal(by["Nuoc mam Nam Ngu 750ml"].affiliateUrl, "", "link thường không bị coi là affiliate");
    assert.equal(by["Nước tẩy trang 400ml"].affiliateUrl, "https://s.shopee.vn/ddd", "bỏ dấu phẩy dính cuối link");
    assert.equal(by["Nước tẩy trang 400ml"].price, 0, "400ml không bị hiểu là giá");
    assert.deepEqual(r.skipped.map((s) => s.reason), ["không có link", "thiếu tên sản phẩm"]);
  });

  test("dán tự do có link ảnh cuối dòng (ảnh Shopee, ảnh .jpg, ảnh tải lên /img/…)", () => {
    const up = "https://sale.example.workers.dev/img/" + "ab12".repeat(8);
    const text = [
      "Kem A | 100000 | https://s.shopee.vn/a | https://down-vn.img.susercontent.com/file/vn-11134207-abc",
      "Kem B | 120000 | https://s.shopee.vn/b | https://cdn.example.com/anh-b.jpg",
      "Kem C | 130000 | https://s.shopee.vn/c | " + up,
      up + " | Kem D | 140000 | https://s.shopee.vn/d",
    ].join("\n");
    const r = parseImport(text, { defaultCat: "Làm đẹp" });
    assert.deepEqual(r.items.map((p) => [p.name, p.price, p.affiliateUrl, p.imageUrl]), [
      ["Kem A", 100000, "https://s.shopee.vn/a", "https://down-vn.img.susercontent.com/file/vn-11134207-abc"],
      ["Kem B", 120000, "https://s.shopee.vn/b", "https://cdn.example.com/anh-b.jpg"],
      ["Kem C", 130000, "https://s.shopee.vn/c", up],
      ["Kem D", 140000, "https://s.shopee.vn/d", up],
    ]);
  });

  test("link affiliate dạng dài của Shopee được nhận là link affiliate", () => {
    assert.equal(linkKind("https://shopee.vn/product/1/2?utm_medium=affiliates&utm_source=an_123"), "shopee-aff");
  });
});

describe("POST /api/admin/import", () => {
  const call = (env, body) =>
    worker.fetch(
      new Request("https://x/api/admin/import", {
        method: "POST",
        headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { ...env, ASSETS: { fetch: () => new Response("") } },
    );

  test("nhập, nhập lại = cập nhật, không nhân đôi", async () => {
    const env = makeEnv();
    let res = await call(env, { cat: "Làm đẹp", text: "Kem A | 100000 | https://s.shopee.vn/a\nKem B | 200000 | https://s.shopee.vn/b" });
    let d = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual([d.added, d.updated], [2, 0]);
    assert.equal(d.catalog.products.length, 2); // sản phẩm mẫu (không có link) không còn được trộn vào
    assert.equal(d.catalog.meta.source, "manual");

    res = await call(env, { cat: "Làm đẹp", text: "Kem A mới | 90000 | https://s.shopee.vn/a" });
    d = await res.json();
    assert.deepEqual([d.added, d.updated], [0, 1]);
    const a = d.catalog.products.find((p) => p.affiliateUrl === "https://s.shopee.vn/a");
    assert.equal(a.name, "Kem A mới");
    assert.equal(a.price, 90000);
    assert.equal(env.DATA.json(KEYS.overrides).products.length, 2);
  });

  test("không giới hạn tổng số sản phẩm; tên không nhận ra → “Khác”, sản phẩm cũ giữ danh mục cũ", async () => {
    const env = makeEnv();
    await call(env, { cat: "Làm đẹp", text: "Qwerty A | 100000 | https://s.shopee.vn/a" });
    const ov = env.DATA.json(KEYS.overrides);
    for (let i = ov.products.length; i < 1499; i++) {
      ov.products.push({ id: "u" + i, name: "Sp " + i, cat: "Thời trang", price: 1000, sold: 1, affiliateUrl: "https://s.shopee.vn/z" + i, source: "manual", addedAt: "2026-12-01T00:00:00Z" });
    }
    env.DATA.store.set(KEYS.overrides, { value: JSON.stringify(ov), options: {} });
    // Đã có 1.499 sản phẩm (quá mức 500/1.500 cũ). Tên không nhận ra danh mục: dòng 1 là sản phẩm cũ, dòng 2–4 mới
    const text = ["Qwerty A mới | 90000 | https://s.shopee.vn/a", "Qwerty X | 1000 | https://s.shopee.vn/x", "Qwerty Y | 1000 | https://s.shopee.vn/y", "Qwerty Z | 1000 | https://s.shopee.vn/zz"].join("\n");
    const d = await (await call(env, { cat: "auto", text })).json();
    assert.deepEqual([d.added, d.updated], [3, 1]);
    assert.equal(d.skippedCount, 0);
    assert.equal(d.categories.fallback, 3, "chỉ đếm sản phẩm thực sự nằm ở “Khác”");
    assert.equal(d.categories.kept, 1);
    assert.deepEqual(d.categories.byCat, { "Làm đẹp": 1, "Khác": 3 });
    const saved = env.DATA.json(KEYS.overrides).products;
    assert.equal(saved.length, 1502);
    const a = saved.find((p) => p.affiliateUrl === "https://s.shopee.vn/a");
    assert.deepEqual([a.name, a.cat], ["Qwerty A mới", "Làm đẹp"], "tên mới không nhận ra → giữ danh mục cũ");
    assert.equal(d.catalog.products.filter((p) => p.cat === "Khác").length, 3, "“Xem và sửa” lọc “Khác” sẽ thấy đúng các sản phẩm đó");
    assert.equal(d.catalog.products.length, 1502, "trang hiện đủ, không cắt bớt");
  });

  test("link shopee.vn thường khi chưa có key → vẫn nhập, kèm cảnh báo", async () => {
    const env = makeEnv();
    const d = await (await call(env, { text: "https://shopee.vn/Ao-thun-i.5.6" })).json();
    assert.equal(d.added, 1);
    assert.match(d.warning, /chưa phải link affiliate/);
  });

  test("không có dòng hợp lệ → 400 kèm lý do", async () => {
    const res = await call(makeEnv(), { text: "không có link nào" });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /dòng 1: không có link/);
  });
});
