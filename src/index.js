// Radar Săn Deal — Cloudflare Worker
//
//   fetch     : phục vụ trang tĩnh (public/) + API
//                 GET /api/products               catalog hiện tại
//                 GET /api/products?date=YYYY-MM-DD ảnh chụp catalog của một ngày (lưu 90 ngày)
//                 GET /api/health                 kiểm tra nhanh
//                 /api/admin/*                    xem admin.js
//                 GET /img/<hash>                 ảnh tải lên từ trang quản trị (uploads.js)
//   scheduled : job tổng hợp hằng ngày + job tìm ảnh mỗi giờ (cron trong wrangler.jsonc — đang tắt)

import { handleAdmin } from "./admin.js";
import { CATALOG_VERSION, assemble, catalogSize, emptyOverrides, rebuildCatalog, emptySources } from "./catalog.js";
import { IMAGE_CRON } from "./config.js";
import { runImageJob } from "./images.js";
import { runJob } from "./job.js";
import { serveImage } from "./uploads.js";
import { KEYS, getJSON, json } from "./util.js";

const PUBLIC_HEADERS = {
  "cache-control": "public, max-age=60",
  "access-control-allow-origin": "*",
};

const rawJSON = (text) => new Response(text, {
  headers: { "content-type": "application/json; charset=utf-8", ...PUBLIC_HEADERS },
});

async function getProducts(env, url) {
  const date = url.searchParams.get("date");
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "date phải có dạng YYYY-MM-DD" }, 400);
    const snapshot = await env.DATA.get(KEYS.history(date), "text");
    return snapshot ? rawJSON(snapshot) : json({ error: "Không có dữ liệu ngày này." }, 404);
  }
  // Mỗi lượt xem trang gọi API này: gửi nguyên văn chuỗi đã lưu, không parse/stringify lại → CPU gần như không đổi dù nhiều sản phẩm.
  const text = await env.DATA.get(KEYS.catalog, "text");
  if (text && text.startsWith(`{"version":${CATALOG_VERSION},`)) return rawJSON(text);
  let catalog = text ? JSON.parse(text) : null;
  if (!catalog) {
    // Chưa chạy job lần nào: ghép từ sản phẩm đã nhập (nếu có), không ghi KV.
    const overrides = await getJSON(env.DATA, KEYS.overrides, emptyOverrides());
    catalog = assemble({ sources: emptySources(), overrides, size: catalogSize(env) });
  } else if (catalog.version !== CATALOG_VERSION) {
    // Catalog ghép bằng code cũ (trước lần deploy này) → ghép lại từ dữ liệu đã lưu, ghi 1 lần.
    const overrides = { ...emptyOverrides(), ...((await getJSON(env.DATA, KEYS.overrides, null)) || {}) };
    catalog = await rebuildCatalog(env, overrides);
  }
  return json(catalog, 200, PUBLIC_HEADERS);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        if (url.pathname === "/api/products" && request.method === "GET") return await getProducts(env, url);
        if (url.pathname === "/api/health") {
          const last = await getJSON(env.DATA, KEYS.lastRun, null);
          return json({ ok: true, lastRun: last ? { at: last.startedAt, ok: last.ok, source: last.source } : null });
        }
        if (url.pathname.startsWith("/api/admin/")) return await handleAdmin(request, env, url);
        return json({ error: "Không có API này." }, 404);
      } catch (err) {
        console.error("API error", url.pathname, err?.stack || err);
        return json({ error: "Lỗi máy chủ, thử lại sau." }, 500);
      }
    }
    if (url.pathname.startsWith("/img/") && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const res = await serveImage(env, url.pathname.slice(5));
        return request.method === "HEAD" ? new Response(null, res) : res;
      } catch (err) {
        console.error("img error", url.pathname, err?.stack || err);
        return new Response("Lỗi máy chủ", { status: 500 });
      }
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env) {
    if (controller.cron === IMAGE_CRON) {
      // Mỗi giờ: tìm ảnh cho sản phẩm nhập tay qua Open API (không có key thì bỏ qua, không ghi KV)
      const stats = await runImageJob(env, { now: controller.scheduledTime });
      console.log("image-job", JSON.stringify(stats));
      return;
    }
    const status = await runJob(env, { trigger: "cron", now: controller.scheduledTime });
    console.log("daily-job", JSON.stringify(status));
  },
};
