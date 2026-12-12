// Cấu hình job tổng hợp hằng ngày.
//
// Mỗi dòng trong DEFAULT_SHOPEE_QUERIES = 1 request tới Shopee Affiliate API, lấy các
// sản phẩm bán chạy nhất (sortType = ITEM_SOLD_DESC) theo từ khóa hoặc mã danh mục Shopee.
// Muốn đổi mà không sửa code: đặt biến SHOPEE_QUERIES (chuỗi JSON cùng định dạng) trong
// wrangler.jsonc hoặc Cloudflare Dashboard → Worker → Settings → Variables.
//   { "cat": "Làm đẹp", "keyword": "kem chống nắng" }
//   { "cat": "Làm đẹp", "productCatId": 100630 }

export const DEFAULT_SHOPEE_QUERIES = [
  { cat: "Làm đẹp", keyword: "nước tẩy trang" },
  { cat: "Làm đẹp", keyword: "kem chống nắng" },
  { cat: "Làm đẹp", keyword: "sữa rửa mặt" },
  { cat: "Làm đẹp", keyword: "lăn khử mùi" },
  { cat: "Thời trang", keyword: "áo thun" },
  { cat: "Thời trang", keyword: "quần jeans" },
  { cat: "Thời trang", keyword: "áo polo nam" },
  { cat: "Thời trang", keyword: "đồ bộ nữ" },
  { cat: "Bách hóa/FMCG", keyword: "nước mắm" },
  { cat: "Bách hóa/FMCG", keyword: "sữa tươi" },
  { cat: "Bách hóa/FMCG", keyword: "mì gói" },
  { cat: "Bách hóa/FMCG", keyword: "kem đánh răng" },
];

// Thứ tự danh mục hiển thị trên trang (danh mục lạ trong dữ liệu sẽ xếp sau).
export const CATEGORY_ORDER = ["Làm đẹp", "Thời trang", "Bách hóa/FMCG", "Điện tử & Phụ kiện", "Nhà cửa & Đời sống"];

// Gói Free của Workers cho phép 50 request ra ngoài mỗi lần chạy:
// tổng (số từ khóa + số link rút gọn cần sinh) phải nằm dưới mức này.
// Cron mỗi giờ chỉ để tìm ảnh (phải khớp triggers.crons trong wrangler.jsonc)
export const IMAGE_CRON = "30 * * * *";

export const SUBREQUEST_BUDGET = 45;
export const MAX_QUERIES = 30;

export function getQueries(env) {
  if (!env.SHOPEE_QUERIES) return { queries: DEFAULT_SHOPEE_QUERIES, error: null };
  try {
    const parsed = JSON.parse(env.SHOPEE_QUERIES);
    const queries = (Array.isArray(parsed) ? parsed : []).filter(
      (q) => q && typeof q.cat === "string" && (typeof q.keyword === "string" || Number.isFinite(q.productCatId)),
    );
    if (!queries.length) throw new Error("không có dòng hợp lệ");
    return { queries: queries.slice(0, MAX_QUERIES), error: null };
  } catch (err) {
    return { queries: DEFAULT_SHOPEE_QUERIES, error: `SHOPEE_QUERIES sai định dạng (${err.message}) — dùng danh sách mặc định.` };
  }
}
