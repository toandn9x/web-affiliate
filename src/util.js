// Tiện ích dùng chung: KV, JSON response, ngày giờ Việt Nam, kiểm tra dữ liệu.

export const KEYS = {
  catalog: "catalog", // danh sách đã ghép, trang web đọc trực tiếp
  sources: "sources", // dữ liệu thô từ Shopee API (chưa có key thì rỗng)
  overrides: "overrides", // chỉnh tay của chủ trang: link, sản phẩm thêm tay, sản phẩm ẩn
  linkCache: "linkcache", // link affiliate đã tự sinh: { productUrl: shortLink }
  imageCache: "imagecache", // ảnh tìm qua Open API cho sản phẩm nhập tay (src/images.js)
  lastRun: "job:last", // kết quả lần chạy job gần nhất
  history: (isoDate) => `history:${isoDate}`, // ảnh chụp catalog theo ngày
};

export const HISTORY_TTL_SECONDS = 90 * 24 * 3600;

export async function getJSON(kv, key, fallback) {
  const value = await kv.get(key, "json");
  return value ?? fallback;
}

export function putJSON(kv, key, value, options) {
  return kv.put(key, JSON.stringify(value), options);
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

/** Ngày theo giờ Việt Nam (UTC+7): { iso: "2026-12-12", vi: "12/12/2026" } */
export function vnDate(ts = Date.now()) {
  const d = new Date(ts + 7 * 3600 * 1000);
  const iso = d.toISOString().slice(0, 10);
  const [y, m, day] = iso.split("-");
  return { iso, vi: `${day}/${m}/${y}` };
}

export function intEnv(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function validUrl(u) {
  if (typeof u !== "string" || !u) return false;
  try {
    const x = new URL(u);
    return x.protocol === "https:" || x.protocol === "http:";
  } catch {
    return false;
  }
}

export function str(value, max = 300) {
  return String(value ?? "").trim().slice(0, max);
}

export function num(value) {
  const n = Number(String(value ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** Chạy fn trên từng phần tử, tối đa `limit` việc cùng lúc; trả kết quả kiểu Promise.allSettled. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i], i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
