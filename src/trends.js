// Xu hướng tính từ chính các lần chủ trang nhập file (CSV Shopee / dán tay) — không gọi Shopee.
// Mỗi sản phẩm nhập tay giữ vài lần ghi nhận p.h = [[ngày, giá, đã bán], ...] (ngày = số ngày theo giờ VN).
// Từ đó trang chủ có các mục:
//   hot   — Tăng nhanh: số đã bán tăng nhiều nhất trong tối đa 7 ngày
//   drop  — Vừa giảm giá: giá hiện tại thấp hơn giá cao nhất ghi nhận trong 7 ngày (≥3%) — số đo thật, không tự suy ra
//   fresh — Mới thêm: sản phẩm thêm trong ngày nhập gần nhất (khi đã có sản phẩm từ trước)
//   top   — Bán chạy nhất: tổng số đã bán (như trước)
import { vnDate } from "./util.js";

export const HIST_MAX = 10; // số lần ghi nhận giữ lại cho mỗi sản phẩm
export const WINDOW_DAYS = 7; // so sánh trong tối đa 7 ngày
export const FRESH_DAYS = 3; // số liệu của sản phẩm cũ hơn lần nhập mới nhất quá 3 ngày → không xét tăng/giảm
export const MIN_DROP_PCT = 3; // giảm dưới 3% coi như dao động, không tính
export const MAX_DROP_PCT = 90; // giảm quá 90% thường là lỗi số liệu
export const SECTION_SIZE = 12;

const DAY_MS = 86400000;

/** Số ngày (theo giờ VN) của một thời điểm. */
export function vnDay(ts = Date.now()) {
  return Math.floor(Date.parse(vnDate(ts).iso + "T00:00:00Z") / DAY_MS);
}

const validEntry = (e) => Array.isArray(e) && e.length === 3 && e.every((x) => Number.isFinite(x));

/** Ghi 1 lần nhận số liệu vào sản phẩm: cùng ngày thì thay, ngày mới thì nối thêm; giữ HIST_MAX lần gần nhất. */
export function recordSnapshot(p, day) {
  const price = Math.max(0, Math.round(+p.price || 0));
  const sold = Math.max(0, Math.round(+p.sold || 0));
  if (!price && !sold) return false;
  const h = Array.isArray(p.h) ? p.h.filter(validEntry) : [];
  const last = h[h.length - 1];
  if (last && last[0] > day) return false; // không ghi lùi ngày
  if (last && last[0] === day) h[h.length - 1] = [day, price, sold];
  else h.push([day, price, sold]);
  p.h = h.slice(-HIST_MAX);
  return true;
}

/**
 * Tăng/giảm của 1 sản phẩm so với các lần ghi nhận trước, tính tại `latestDay` (ngày nhập gần nhất của cả danh sách).
 * Trả {} nếu chưa đủ dữ liệu; có thể có { gain, gainDays } và/hoặc { dropFrom, dropPct }.
 */
export function trendOf(h, latestDay) {
  const list = Array.isArray(h) ? h.filter(validEntry) : [];
  if (list.length < 2) return {};
  const cur = list[list.length - 1];
  if (latestDay - cur[0] > FRESH_DAYS) return {}; // sản phẩm lâu không có trong file nhập → số liệu cũ
  const past = list.slice(0, -1).filter((e) => cur[0] - e[0] > 0 && cur[0] - e[0] <= WINDOW_DAYS);
  if (!past.length) return {};
  const out = {};
  const base = past[0]; // lần ghi nhận cũ nhất trong cửa sổ
  if (cur[2] > base[2]) {
    out.gain = cur[2] - base[2];
    out.gainDays = cur[0] - base[0];
  }
  const ref = Math.max(...past.map((e) => e[1]));
  if (cur[1] > 0 && ref > cur[1]) {
    const pct = Math.round(((ref - cur[1]) / ref) * 100);
    if (pct >= MIN_DROP_PCT && pct <= MAX_DROP_PCT) {
      out.dropFrom = ref;
      out.dropPct = pct;
    }
  }
  return out;
}

const dayOf = (iso) => (Date.parse(iso) ? vnDay(Date.parse(iso)) : null);

/** Ngày nhập gần nhất của cả danh sách (lần ghi nhận / thêm mới muộn nhất). */
export function latestDayOf(products) {
  let d = null;
  for (const p of products) {
    const h = Array.isArray(p.h) ? p.h : [];
    const last = h.length ? h[h.length - 1][0] : null;
    for (const x of [last, dayOf(p.addedAt)]) if (Number.isFinite(x) && (d === null || x > d)) d = x;
  }
  return d;
}

/**
 * Gắn chỉ số xu hướng vào sản phẩm công khai (theo id) và lập các mục trang chủ.
 * `manual`: sản phẩm nhập tay (có h, addedAt); `publicById`: Map id → sản phẩm công khai (bị sửa tại chỗ).
 */
export function buildSections(manual, publicById, size = SECTION_SIZE) {
  const latest = latestDayOf(manual);
  const sections = { hot: [], drop: [], fresh: [] };
  if (latest === null) return sections;
  const hot = [];
  const drop = [];
  const fresh = [];
  let older = 0;
  for (const p of manual) {
    const pub = publicById.get(p.id);
    if (!pub) continue; // bị ẩn
    const t = trendOf(p.h, latest);
    if (t.gain) {
      pub.gain = t.gain;
      pub.gainDays = t.gainDays;
      hot.push(pub);
    }
    if (t.dropPct) {
      pub.dropFrom = t.dropFrom;
      pub.dropPct = t.dropPct;
      drop.push(pub);
    }
    const added = dayOf(p.addedAt);
    if (added !== null && added === latest) fresh.push(pub);
    else older++;
  }
  // Tăng nhanh: theo số bán thêm mỗi ngày, rồi tổng số bán thêm
  hot.sort((a, b) => b.gain / b.gainDays - a.gain / a.gainDays || b.gain - a.gain || b.sold - a.sold);
  drop.sort((a, b) => b.dropPct - a.dropPct || b.sold - a.sold);
  fresh.sort((a, b) => b.sold - a.sold);
  sections.hot = hot.slice(0, size).map((p) => p.id);
  sections.drop = drop.slice(0, size).map((p) => p.id);
  // Lần nhập đầu tiên (mọi sản phẩm đều mới) thì không có mục "Mới thêm"
  if (older > 0) {
    fresh.forEach((p) => (p.isNew = true));
    sections.fresh = fresh.slice(0, size).map((p) => p.id);
  }
  return sections;
}
