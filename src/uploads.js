// Ảnh tải lên từ trang quản trị (dán / kéo thả / chọn ảnh không có link sẵn):
// trình duyệt đã thu nhỏ (≤ 900px, WebP/JPEG) rồi gửi lên; lưu trong KV khóa "img:<sha256>"
// và phục vụ công khai ở /img/<sha256> (nội dung theo băm → cache vĩnh viễn được).
//   POST /api/admin/upload-image   body = bytes ảnh   → { url, size, type }
//   GET  /img/<hash>                                    → bytes ảnh
import { json } from "./util.js";

export const MAX_UPLOAD = 600 * 1024;
const HASH_RE = /^[0-9a-f]{32}$/;

/** Nhận dạng ảnh theo byte đầu (không tin content-type) — chỉ JPEG/PNG/GIF/WebP, không nhận SVG. */
export function sniffImage(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  const ascii = (s, e) => String.fromCharCode(...b.slice(s, e));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function uploadImage(request, env) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_UPLOAD) return json({ error: "Ảnh quá lớn (tối đa 600 KB sau khi thu nhỏ)." }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) return json({ error: "Chưa có ảnh." }, 400);
  if (bytes.length > MAX_UPLOAD) return json({ error: "Ảnh quá lớn (tối đa 600 KB sau khi thu nhỏ)." }, 413);
  const type = sniffImage(bytes);
  if (!type) return json({ error: "Chỉ nhận ảnh JPG, PNG, WebP hoặc GIF." }, 415);
  const hash = (await sha256Hex(bytes)).slice(0, 32);
  const key = "img:" + hash;
  // Cùng ảnh đã có thì khỏi ghi lại (tiết kiệm lượt ghi KV)
  if (!(await env.DATA.get(key, "arrayBuffer"))) {
    await env.DATA.put(key, bytes, { metadata: { type, size: bytes.length, at: new Date().toISOString() } });
  }
  return json({ url: new URL("/img/" + hash, request.url).href, size: bytes.length, type });
}

export async function serveImage(env, hash) {
  if (!HASH_RE.test(hash)) return new Response("Không có ảnh", { status: 404 });
  const { value, metadata } = await env.DATA.getWithMetadata("img:" + hash, "arrayBuffer");
  if (!value) return new Response("Không có ảnh", { status: 404 });
  const type = metadata?.type || sniffImage(new Uint8Array(value)) || "application/octet-stream";
  return new Response(value, {
    headers: {
      "content-type": type,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
