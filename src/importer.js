// Nhập sản phẩm hàng loạt — dùng khi chưa có Shopee Open API.
//
// Nhận một trong hai dạng:
//   1. CSV/TSV có dòng tiêu đề, vd. file tải về từ "Lấy link hàng loạt" (Batch Get Link) của
//      Shopee Affiliate: Item Id, Item Name, Price, Sales, Shop Name, Product Link, Offer Link…
//      (tiêu đề tiếng Anh hoặc tiếng Việt, phân cách bằng dấu phẩy, chấm phẩy hoặc tab).
//   2. Danh sách tự do, mỗi dòng một sản phẩm:  Tên sản phẩm | giá | đã bán | link
//      (chỉ cần tên + link; thứ tự các phần tùy ý; link shopee.vn có tên trong URL thì có thể bỏ tên).
//
// Sản phẩm có shopId/itemId nhận id "sp-<shop>-<item>" — trùng id với dữ liệu Shopee API, nên
// khi API được duyệt sẽ không bị lặp. Nhập lại cùng sản phẩm = cập nhật, không thêm bản mới.

import { resolveCategory } from "./categories.js";
import { linkKind } from "./links.js";
import { str, validUrl } from "./util.js";

const COLUMNS = [
  ["affiliateUrl", /^(offerlink|trackablelink|affiliatelink|afflink|shortlink|linkuudai|linkaffiliate|linkaff|linktiepthi|linktiepthilienket|linkrutgon|linkchiase)$/],
  ["productUrl", /^(productlink|itemlink|linksanpham|originallink|originalurl|producturl|linkgoc)$/],
  ["link", /^(link|url|duongdan)$/],
  ["name", /^(itemname|productname|tensanpham|ten|name|sanpham|title|tieude)$/],
  ["price", /^(price|gia|giaban|itemprice|giasanpham|pricevnd|giavnd|giathapnhat|minprice|pricemin|giatu)$/],
  ["sold", /^(sales|sold|daban|doanhso|luotban|soluongdaban|itemsold|historicalsold)$/],
  ["imageUrl", /^(image|imageurl|imagelink|anh|hinh|hinhanh|linkanh|anhsanpham|thumbnail)$/],
  ["brand", /^(shopname|tenshop|shop|brand|thuonghieu|nhanhang|cuahang)$/],
  ["cat", /^(category|danhmuc|nganhhang|cat|nhom)$/],
  ["platform", /^(platform|san|kenh)$/],
  ["itemId", /^(itemid|masanpham)$/],
  ["shopId", /^(shopid|mashop)$/],
];

export function normalizeHeader(h) {
  return String(h)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** "159.000đ" → 159000, "1,2k" → 1200, "99.000 - 129.000" → 99000, "159000.00" → 159000 */
export function parseVN(value) {
  if (value == null) return 0;
  let t = String(value).toLowerCase().replace(/\s+/g, "");
  t = t.split(/[-~]/)[0];
  let mult = 1;
  const unit = /(k|tr|m)\+?$/.exec(t.replace(/[₫đ]|vn[dđ]/g, ""));
  if (unit) mult = unit[1] === "k" ? 1e3 : 1e6;
  t = t.replace(/[^0-9.,]/g, "");
  if (!t) return 0;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t) && mult === 1) t = t.replace(/[.,]/g, "");
  else t = t.replace(/,/g, ".");
  const n = parseFloat(t);
  return Number.isFinite(n) ? Math.round(n * mult) : 0;
}

const NUMERIC_PART = /^(?:[₫đ]|vn[dđ])?\s*\d[\d.,]*\s*(?:k|tr|m|[₫đ]|vn[dđ])?\s*\+?$/i;
const URL_RE = /https?:\/\/[^\s|"'<>]+/gi;

export function parseCSV(text, delim) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

function mapHeader(cells) {
  const idx = {};
  cells.forEach((cell, i) => {
    const key = normalizeHeader(cell);
    const hit = COLUMNS.find(([, re]) => re.test(key));
    if (hit && idx[hit[0]] == null) idx[hit[0]] = i;
  });
  return idx;
}

// Giữ giống isImgLink() trong public/admin/index.html. /img/<sha256> = ảnh tải lên từ trang quản trị (uploads.js).
function isImageUrl(u) {
  return /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u) || /susercontent\.com|cf\.shopee\.vn\/file|img\.ltwebstatic|\/img\/[0-9a-f]{32}([?#]|$)/i.test(u);
}

export function shopeeIds(url) {
  const m = /-i\.(\d+)\.(\d+)/.exec(url || "") || /\/product\/(\d+)\/(\d+)/.exec(url || "");
  return m ? { shopId: m[1], itemId: m[2] } : null;
}

function nameFromSlug(url) {
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    const m = /^\/(.+)-i\.\d+\.\d+/.exec(path);
    return m ? m[1].replace(/-+/g, " ").replace(/\s+/g, " ").trim() : "";
  } catch {
    return "";
  }
}

function hash36(s) {
  let h = 0x811c9dc5;
  for (const ch of s) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function buildItem(raw, defaultCat, line) {
  let affiliateUrl = validUrl(raw.affiliateUrl) ? raw.affiliateUrl : "";
  let productUrl = validUrl(raw.productUrl) ? raw.productUrl : "";
  let imageUrl = validUrl(raw.imageUrl) ? raw.imageUrl : "";
  for (const u of raw.links || []) {
    if (!validUrl(u)) continue;
    if (isImageUrl(u)) imageUrl ||= u;
    else if (linkKind(u) === "shopee-product") productUrl ||= u;
    else affiliateUrl ||= u;
  }
  if (!affiliateUrl && !productUrl) return { skip: "không có link" };

  const ids = shopeeIds(productUrl) || shopeeIds(affiliateUrl) ||
    (raw.itemId && raw.shopId ? { shopId: String(raw.shopId).replace(/\D/g, ""), itemId: String(raw.itemId).replace(/\D/g, "") } : null);
  const name = str(raw.name) || nameFromSlug(productUrl) || nameFromSlug(affiliateUrl);
  if (!name) return { skip: "thiếu tên sản phẩm" };

  const platform = /tiktok/i.test(raw.platform || "") || linkKind(affiliateUrl) === "tiktok" ? "tiktok" : "shopee";
  const id = ids && ids.shopId && ids.itemId ? `sp-${ids.shopId}-${ids.itemId}` : "x" + hash36(affiliateUrl || productUrl);
  const { cat, how } = resolveCategory({ raw: raw.cat, name, chosen: defaultCat });
  return {
    item: {
      id,
      catHow: how,
      source: "manual",
      platform,
      cat,
      brand: str(raw.brand, 120),
      name,
      price: parseVN(raw.price),
      sold: parseVN(raw.sold),
      imageUrl,
      productUrl,
      affiliateUrl,
      line,
    },
  };
}

function fromTable(rows, idx, defaultCat) {
  const items = [];
  const skipped = [];
  rows.forEach((cells, i) => {
    const get = (k) => (idx[k] != null ? String(cells[idx[k]] ?? "").trim() : "");
    const raw = {};
    for (const [k] of COLUMNS) if (k !== "link") raw[k] = get(k);
    raw.links = [get("link")];
    const r = buildItem(raw, defaultCat, i + 2);
    if (r.item) items.push(r.item);
    else skipped.push({ line: i + 2, reason: r.skip });
  });
  return { items, skipped };
}

function fromLines(lines, defaultCat) {
  const items = [];
  const skipped = [];
  lines.forEach((text, i) => {
    const line = i + 1;
    if (!text.trim() || /^\s*#/.test(text)) return;
    const links = (text.match(URL_RE) || []).map((u) => u.replace(/[),.;]+$/, ""));
    if (!links.length) {
      skipped.push({ line, reason: "không có link" });
      return;
    }
    const noUrl = text.replace(URL_RE, "|");
    const tidy = (parts) => parts.map((s) => s.replace(/^[\s\-–]+|[\s\-–]+$/g, "")).filter(Boolean);
    let rest = tidy(noUrl.split(/[|\t;]/));
    if (rest.length === 1) rest = tidy(rest[0].split(/\s+[-–]\s+/));
    const numbers = rest.filter((s) => NUMERIC_PART.test(s));
    const words = rest.filter((s) => !NUMERIC_PART.test(s));
    let name = words[0] || "";
    // "Kem chống nắng 119.000đ" → tách giá dính cuối tên (cần ký hiệu tiền hoặc ≥ 4 chữ số)
    const tail = /^(.*\S)\s+((?:[₫đ]\s*)?\d[\d.,]*\s*(?:k|[₫đ]|vn[dđ])?)$/i.exec(name);
    if (tail && (/[₫đkK]|vn/i.test(tail[2]) || tail[2].replace(/\D/g, "").length >= 4)) {
      name = tail[1];
      numbers.unshift(tail[2]);
    }
    const r = buildItem({ name, price: numbers[0], sold: numbers[1], links }, defaultCat, line);
    if (r.item) items.push(r.item);
    else skipped.push({ line, reason: r.skip });
  });
  return { items, skipped };
}

/** Trả { items, skipped: [{ line, reason }], format: "table" | "lines" } */
/** defaultCat: danh mục chủ trang chọn ở form; "" = tự nhận theo tên sản phẩm. */
export function parseImport(text, { defaultCat = "", maxRows = 500 } = {}) {
  const clean = String(text || "").replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/).find((l) => l.trim()) || "";
  for (const delim of ["\t", ";", ","]) {
    if (!firstLine.includes(delim)) continue;
    const idx = mapHeader(parseCSV(firstLine, delim)[0] || []);
    if (idx.name != null || idx.affiliateUrl != null || idx.productUrl != null) {
      const rows = parseCSV(clean, delim).slice(1, maxRows + 1);
      return { format: "table", ...fromTable(rows, idx, defaultCat) };
    }
  }
  return { format: "lines", ...fromLines(clean.split(/\r?\n/).slice(0, maxRows), defaultCat) };
}
