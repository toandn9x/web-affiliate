// KV giả (trong bộ nhớ) và Shopee Affiliate API giả — kiểm tra chữ ký giống server thật.
import { createHash } from "node:crypto";

export class FakeKV {
  constructor() {
    this.store = new Map();
    this.puts = [];
  }
  async get(key, type) {
    if (!this.store.has(key)) return null;
    const v = this.store.get(key).value;
    if (type === "arrayBuffer") return v instanceof Uint8Array ? v.slice().buffer : new TextEncoder().encode(v).buffer;
    return type === "json" ? JSON.parse(v) : v;
  }
  async getWithMetadata(key, type) {
    if (!this.store.has(key)) return { value: null, metadata: null };
    return { value: await this.get(key, type), metadata: this.store.get(key).options.metadata || null };
  }
  async put(key, value, options = {}) {
    this.puts.push({ key, options });
    this.store.set(key, { value, options });
  }
  json(key) {
    return this.store.has(key) ? JSON.parse(this.store.get(key).value) : null;
  }
}

const sha = (s) => createHash("sha256").update(s).digest("hex");
const idOf = (s) => parseInt(sha(s).slice(0, 8), 16);

/**
 * Trả fetch giả. options.fail = true → mọi request trả lỗi GraphQL.
 * Mỗi từ khóa trả 3 sản phẩm; sản phẩm "chung" xuất hiện ở mọi từ khóa (để test loại trùng).
 */
export function fakeShopee({ appId = "app1", secret = "sec1", fail = false } = {}) {
  const calls = { offers: [], shortLinks: [], items: [], badSignature: 0 };
  async function fetchImpl(url, init) {
    const body = init.body;
    const auth = init.headers.authorization;
    const m = /^SHA256 Credential=(.+), Timestamp=(\d+), Signature=([0-9a-f]{64})$/.exec(auth || "");
    const respond = (obj, status = 200) => new Response(JSON.stringify(obj), { status });
    if (!m || m[1] !== appId || sha(`${m[1]}${m[2]}${body}${secret}`) !== m[3]) {
      calls.badSignature++;
      return respond({ errors: [{ message: "error", extensions: { code: 10020, message: "Invalid Signature" } }] });
    }
    if (fail) return respond({ errors: [{ message: "error", extensions: { code: 10030, message: "Rate limit" } }] });

    const { query } = JSON.parse(body);
    const byItem = /productOfferV2\(shopId: (\d+), itemId: (\d+)/.exec(query);
    if (byItem) {
      // Tra ảnh theo mã: mã sản phẩm kết thúc bằng 0 → API không có sản phẩm này
      const [, shopId, itemId] = byItem;
      calls.items.push(itemId);
      const nodes = itemId.endsWith("0") ? [] : [{ itemId: Number(itemId), shopId: Number(shopId), imageUrl: `https://cf.shopee.vn/file/img${itemId}` }];
      return respond({ data: { productOfferV2: { nodes } } });
    }
    if (query.includes("productOfferV2")) {
      const keyword = JSON.parse(/keyword: ("(?:[^"\\]|\\.)*")/.exec(query)[1]);
      calls.offers.push(keyword);
      const node = (name, sales, extra = {}) => ({
        itemId: idOf(name),
        shopId: 77,
        productName: name,
        shopName: "Shop " + keyword,
        imageUrl: "https://cf.shopee.vn/file/" + idOf(name),
        priceMin: "99000",
        priceMax: "129000",
        sales,
        ratingStar: "4.8",
        commissionRate: "0.07",
        productLink: `https://shopee.vn/product/77/${idOf(name)}`,
        offerLink: `https://s.shopee.vn/off${idOf(name)}`,
        ...extra,
      });
      return respond({
        data: {
          productOfferV2: {
            nodes: [
              node(`${keyword} A`, 5000),
              node(`${keyword} B`, 3000),
              node("Sản phẩm chung", 9999),
              node(`${keyword} không giá`, 100, { priceMin: "", priceMax: "" }),
            ],
            pageInfo: { hasNextPage: false },
          },
        },
      });
    }
    if (query.includes("generateShortLink")) {
      const originUrl = JSON.parse(/originUrl: ("(?:[^"\\]|\\.)*")/.exec(query)[1]);
      calls.shortLinks.push({ originUrl, query });
      return respond({ data: { generateShortLink: { shortLink: `https://s.shopee.vn/gen${idOf(originUrl)}` } } });
    }
    return respond({ errors: [{ message: "unknown query" }] }, 400);
  }
  return { fetchImpl, calls, appId, secret };
}

export function makeEnv(overrides = {}) {
  return { DATA: new FakeKV(), ADMIN_TOKEN: "admin-secret", ...overrides };
}

/** Dữ liệu nguồn giả như lấy từ Shopee API: n sản phẩm m1…mn, lượt bán giảm dần. */
export function apiSources(n = 18, fetchedAt = "2026-12-11T23:00:00Z") {
  const cats = ["Làm đẹp", "Thời trang", "Bách hóa/FMCG"];
  const items = Array.from({ length: n }, (_, i) => ({
    id: "m" + (i + 1),
    platform: "shopee",
    cat: cats[i % cats.length],
    brand: "Shop " + (i + 1),
    name: "Sản phẩm " + (i + 1),
    price: 100000 + i * 1000,
    sold: (n - i) * 1000,
    affiliateUrl: "https://s.shopee.vn/m" + (i + 1),
    source: "shopee-api",
  }));
  return { source: "shopee-api", fetchedAt, items };
}
