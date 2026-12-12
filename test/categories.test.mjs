import { test, describe } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { classify, resolveCategory } from "../src/categories.js";
import { parseImport } from "../src/importer.js";
import { KEYS } from "../src/util.js";
import { apiSources, makeEnv } from "./fakes.mjs";

// 18 tên sản phẩm bán chạy tiêu biểu kèm danh mục đúng
const SAMPLES = [
  ["Nước tẩy trang Garnier Micellar Cleansing Water 400ml & 700ml", "Làm đẹp"],
  ["Nước tẩy trang L'Oreal Paris Micellar Water 3-in-1 400ml", "Làm đẹp"],
  ["Tẩy tế bào chết body Dove 280g", "Làm đẹp"],
  ["Combo 2 Nước tẩy trang bí đao Cocoon 500ml", "Làm đẹp"],
  ["Sữa chống nắng Bioré UV Smooth Velvet SPF50+ PA++++ 30ml", "Làm đẹp"],
  ["Combo lăn khử mùi COLORKEY ROSÉ 50ml", "Làm đẹp"],
  ["Kem đánh răng P/S Ultra White 100g", "Bách hóa/FMCG"],
  ["Áo lót Visecret Bra 241050", "Thời trang"],
  ["Combo 3 quần lót nam Trunk Bamboo Coolmate", "Thời trang"],
  ["Quần jeans Calem.Club Ver.1", "Thời trang"],
  ["Áo thun boxy tay dài Miucho họa tiết hoạt hình", "Thời trang"],
  ["Áo polo nam trơn VIVIP chất cá sấu, co giãn 4 chiều", "Thời trang"],
  ["Bộ mặc nhà nữ chất lụa Thái", "Thời trang"],
  ["Combo 2 nước mắm Nam Ngư 750ml / 900ml", "Bách hóa/FMCG"],
  ["Xốt phô mai Tanzy Foods 500g", "Bách hóa/FMCG"],
  ["Thùng 12 hộp sữa tươi Vinamilk Green Farm cao đạm không lactose 250ml", "Bách hóa/FMCG"],
  ["Nước uống giấm lựu đỏ mâm xôi Hongcho O'Food 500ml / 900ml", "Bách hóa/FMCG"],
  ["Thùng 30 gói mì tươi Vifon 70g/gói", "Bách hóa/FMCG"],
];

describe("Tự phân loại danh mục", () => {
  test("phân loại đúng 18 tên sản phẩm tiêu biểu", () => {
    const wrong = SAMPLES.filter(([name, cat]) => classify(name) !== cat).map(([name, cat]) => `${name} → ${classify(name)} (đúng: ${cat})`);
    assert.deepEqual(wrong, []);
  });

  test("cụm dài thắng cụm ngắn ở danh mục khác", () => {
    assert.equal(classify("Kem đánh răng Colgate 180g"), "Bách hóa/FMCG"); // không phải "kem" → Làm đẹp
    assert.equal(classify("Sữa rửa mặt Cetaphil 125ml"), "Làm đẹp"); // không phải "sữa" → Bách hóa
    assert.equal(classify("Khăn giấy rút Pulppy"), "Bách hóa/FMCG"); // không phải "giấy"(giày) → Thời trang
    assert.equal(classify("Giày thể thao nam"), "Thời trang");
    assert.equal(classify("Nước tẩy trang Bioderma"), "Làm đẹp"); // không phải "nước tẩy" → Bách hóa
  });

  test("giữ dấu khi so khớp: kèm ≠ kem, giấy ≠ giày; hoá = hóa", () => {
    assert.equal(classify("Sạc dự phòng 30000mAh Kèm 4 Đầu Sạc"), "Điện tử & Phụ kiện");
    assert.equal(classify("Giấy ăn rút Topgia 4 lớp"), "Bách hóa/FMCG");
    assert.equal(classify("Set 3 cuộn túi rác đen tự phân hủy"), "Nhà cửa & Đời sống");
    assert.equal(classify("Sơn móng tay"), "Làm đẹp");
    assert.equal(classify("BÁCH HOÁ ONLINE"), "Bách hóa/FMCG");
    assert.equal(classify("Ốp Lưng iPhone TPU Chống Sốc, Bảo Vệ Camera"), "Điện tử & Phụ kiện");
    assert.equal(classify("Quạt Tản Nhiệt Điện Thoại Có Đèn RGB"), "Điện tử & Phụ kiện");
    assert.equal(classify("Quạt Tích Điện Để Bàn 2 Cấp Độ Gió"), "Nhà cửa & Đời sống");
  });

  test("không dấu / viết hoa vẫn nhận", () => {
    assert.equal(classify("AO THUN NAM COTTON"), "Thời trang");
    assert.equal(classify("Nuoc mam Nam Ngu 750ml"), "Bách hóa/FMCG");
  });

  test("không nhận ra → null; resolveCategory → Khác", () => {
    assert.equal(classify("Bút bi gel 0.5mm"), null);
    assert.deepEqual(resolveCategory({ name: "Bút bi gel 0.5mm" }), { cat: "Khác", how: "fallback" });
  });

  test("ưu tiên: cột trong file > danh mục chọn ở form > tự nhận", () => {
    assert.deepEqual(resolveCategory({ raw: "Sắc Đẹp", name: "Áo thun" }), { cat: "Làm đẹp", how: "file" }); // tên danh mục Shopee
    assert.deepEqual(resolveCategory({ raw: "thời trang", name: "x" }), { cat: "Thời trang", how: "file" });
    assert.deepEqual(resolveCategory({ raw: "Nhà Cửa & Đời Sống", name: "x" }), { cat: "Nhà cửa & Đời sống", how: "file" });
    assert.deepEqual(resolveCategory({ raw: "Sách & Tạp Chí", name: "x" }), { cat: "Sách & Tạp Chí", how: "file" }); // danh mục mới
    assert.deepEqual(resolveCategory({ raw: "100630", name: "Áo thun" }), { cat: "Thời trang", how: "auto" }); // mã số → bỏ qua
    assert.deepEqual(resolveCategory({ name: "Áo thun", chosen: "Làm đẹp" }), { cat: "Làm đẹp", how: "chosen" });
  });

  test("nhập danh sách ở chế độ tự nhận", () => {
    const r = parseImport(
      ["Kem chống nắng Anessa | 459000 | https://s.shopee.vn/a", "Quần jeans ống rộng | 230000 | https://s.shopee.vn/b",
        "Mì tươi Vifon thùng 30 gói | 211000 | https://s.shopee.vn/c", "Bút bi gel | 25000 | https://s.shopee.vn/d"].join("\n"),
    );
    assert.deepEqual(r.items.map((p) => [p.cat, p.catHow]), [
      ["Làm đẹp", "auto"], ["Thời trang", "auto"], ["Bách hóa/FMCG", "auto"], ["Khác", "fallback"],
    ]);
  });
});

describe("API danh mục", () => {
  const call = (env, method, path, body) =>
    worker.fetch(
      new Request("https://x" + path, {
        method,
        headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }),
      { ...env, ASSETS: { fetch: () => new Response("") } },
    );

  test("nhập tự phân loại + thống kê; sửa danh mục tay được giữ khi nhập lại; 'Khác' xếp cuối", async () => {
    const env = makeEnv();
    let d = await (await call(env, "POST", "/api/admin/import", {
      cat: "auto",
      text: "Áo polo nam | 158000 | https://s.shopee.vn/p1\nBút bi gel | 25000 | https://s.shopee.vn/p2",
    })).json();
    assert.deepEqual([d.categories.auto, d.categories.fallback], [1, 1]);
    assert.deepEqual(d.categories.byCat, { "Thời trang": 1, "Khác": 1 });
    assert.equal(d.catalog.meta.categories.at(-1), "Khác");

    const vac = d.catalog.products.find((p) => p.name === "Bút bi gel");
    d = await (await call(env, "PUT", "/api/admin/category", { id: vac.id, cat: "Văn phòng phẩm" })).json();
    assert.equal(d.catalog.products.find((p) => p.id === vac.id).cat, "Văn phòng phẩm");
    assert.ok(d.catalog.meta.categories.includes("Văn phòng phẩm"));

    // Nhập lại cùng sản phẩm: danh mục sửa tay không bị ghi đè
    d = await (await call(env, "POST", "/api/admin/import", { text: "Bút bi gel | 22000 | https://s.shopee.vn/p2" })).json();
    const again = d.catalog.products.find((p) => p.id === vac.id);
    assert.deepEqual([again.cat, again.price], ["Văn phòng phẩm", 22000]);

    // Sửa danh mục cho sản phẩm lấy tự động từ Shopee API (không phải sản phẩm tay); xóa thì về danh mục gốc
    const blank = makeEnv();
    blank.DATA.store.set(KEYS.sources, { value: JSON.stringify(apiSources()), options: {} });
    d = await (await call(blank, "PUT", "/api/admin/category", { id: "m8", cat: "Làm đẹp" })).json();
    assert.equal(d.catalog.products.find((p) => p.id === "m8").cat, "Làm đẹp");
    d = await (await call(blank, "PUT", "/api/admin/category", { id: "m8", cat: "" })).json();
    assert.equal(d.catalog.products.find((p) => p.id === "m8").cat, "Thời trang");
  });

  test("thêm 1 sản phẩm không chọn danh mục → tự nhận", async () => {
    const env = makeEnv();
    const d = await (await call(env, "POST", "/api/admin/products", {
      name: "Son kem lì Romand", price: 159000, link: "https://s.shopee.vn/s1", cat: "auto",
    })).json();
    assert.equal(d.catalog.products.find((p) => p.id === d.id).cat, "Làm đẹp");
  });
});
