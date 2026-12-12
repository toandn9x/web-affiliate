// Ảnh tải lên từ trang quản trị: POST /api/admin/upload-image → KV "img:<hash>" → GET /img/<hash>
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { sniffImage, MAX_UPLOAD } from "../src/uploads.js";
import { makeEnv } from "./fakes.mjs";

// PNG 1×1 thật
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
const WEBP_HEAD = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);

const send = (env, method, path, { token, body, type = "image/png" } = {}) => {
  const headers = { "content-type": type };
  if (token) headers.authorization = "Bearer " + token;
  return worker.fetch(new Request("https://radar.example" + path, { method, headers, body }), { ...env, ASSETS: { fetch: () => new Response("asset") } });
};

describe("Ảnh tải lên", () => {
  let env;
  beforeEach(() => { env = makeEnv(); });

  test("nhận dạng ảnh theo byte đầu, không nhận SVG/HTML", () => {
    assert.equal(sniffImage(PNG), "image/png");
    assert.equal(sniffImage(WEBP_HEAD), "image/webp");
    assert.equal(sniffImage(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), "image/jpeg");
    assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
    assert.equal(sniffImage(new TextEncoder().encode("<html><script>alert(1)</script>")), null);
  });

  test("tải lên → link /img/<hash> → xem được công khai, cache dài, gắn được cho sản phẩm", async () => {
    const res = await send(env, "POST", "/api/admin/upload-image", { token: "admin-secret", body: PNG });
    assert.equal(res.status, 200);
    const d = await res.json();
    assert.match(d.url, /^https:\/\/radar\.example\/img\/[0-9a-f]{32}$/);
    assert.equal(d.type, "image/png");
    assert.equal(env.DATA.puts.filter((p) => p.key.startsWith("img:")).length, 1);

    const img = await send(env, "GET", new URL(d.url).pathname);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.match(img.headers.get("cache-control"), /immutable/);
    assert.equal(img.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(new Uint8Array(await img.arrayBuffer()), PNG);

    // Tải lại đúng ảnh đó → cùng link, không ghi KV lần nữa
    const again = await (await send(env, "POST", "/api/admin/upload-image", { token: "admin-secret", body: PNG })).json();
    assert.equal(again.url, d.url);
    assert.equal(env.DATA.puts.filter((p) => p.key.startsWith("img:")).length, 1);

    // Link ảnh tải lên dùng được để gắn cho sản phẩm (sản phẩm mẫu → overrides.images)
    const put = await worker.fetch(new Request("https://radar.example/api/admin/image", {
      method: "PUT", headers: { authorization: "Bearer admin-secret", "content-type": "application/json" },
      body: JSON.stringify({ id: "sp01", url: d.url }),
    }), { ...env, ASSETS: { fetch: () => new Response("asset") } });
    assert.equal(put.status, 200);
  });

  test("từ chối: không có mã, không phải ảnh, rỗng, quá lớn; link /img sai → 404", async () => {
    assert.equal((await send(env, "POST", "/api/admin/upload-image", { body: PNG })).status, 401);
    assert.equal((await send(env, "POST", "/api/admin/upload-image", { token: "admin-secret", body: new TextEncoder().encode("<svg></svg>"), type: "image/svg+xml" })).status, 415);
    assert.equal((await send(env, "POST", "/api/admin/upload-image", { token: "admin-secret", body: new Uint8Array(0) })).status, 400);
    const big = new Uint8Array(MAX_UPLOAD + 1); big.set(PNG);
    assert.equal((await send(env, "POST", "/api/admin/upload-image", { token: "admin-secret", body: big })).status, 413);
    assert.equal(env.DATA.puts.length, 0, "không ghi gì khi từ chối");
    assert.equal((await send(env, "GET", "/img/khong-hop-le")).status, 404);
    assert.equal((await send(env, "GET", "/img/" + "a".repeat(32))).status, 404);
  });
});
