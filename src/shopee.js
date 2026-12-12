// Client cho Shopee Affiliate Open API (GraphQL) — https://affiliate.shopee.vn/open_api
//
// Xác thực: header
//   Authorization: SHA256 Credential=<AppId>, Timestamp=<unix giây>, Signature=<sha256hex(AppId + Timestamp + Payload + Secret)>
// trong đó Payload là nguyên văn body JSON gửi đi.

import { num, pool, str, validUrl } from "./util.js";

export const DEFAULT_ENDPOINT = "https://open-api.affiliate.shopee.vn/graphql";

// Trường lấy về cho mỗi sản phẩm. Nếu Shopee đổi schema, chỉ cần sửa ở đây và trong mapOffer().
const OFFER_FIELDS = "itemId shopId productName shopName imageUrl priceMin priceMax sales ratingStar commissionRate productLink offerLink";

export function hasShopeeCreds(env) {
  return Boolean(env.SHOPEE_APP_ID && env.SHOPEE_SECRET);
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signedHeaders(appId, secret, payload, nowMs = Date.now()) {
  const timestamp = Math.floor(nowMs / 1000);
  const signature = await sha256Hex(`${appId}${timestamp}${payload}${secret}`);
  return {
    "content-type": "application/json",
    authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
  };
}

export async function shopeeGraphQL(env, query, fetchImpl = fetch) {
  const payload = JSON.stringify({ query });
  const res = await fetchImpl(env.SHOPEE_API_URL || DEFAULT_ENDPOINT, {
    method: "POST",
    headers: await signedHeaders(env.SHOPEE_APP_ID, env.SHOPEE_SECRET, payload),
    body: payload,
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  }
  if (Array.isArray(body.errors) && body.errors.length) {
    const e = body.errors[0];
    const code = e.extensions?.code ? ` (mã ${e.extensions.code})` : "";
    throw new Error(`${e.extensions?.message || e.message || "lỗi không rõ"}${code}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return body.data;
}

/** GraphQL string literal: JSON.stringify cho chuỗi hợp lệ với cú pháp GraphQL. */
const gqlStr = (s) => JSON.stringify(String(s));

export function offersQuery(q, limit) {
  const args = [`sortType: 2`, `page: 1`, `limit: ${limit}`]; // 2 = ITEM_SOLD_DESC (bán chạy nhất)
  if (q.keyword) args.unshift(`keyword: ${gqlStr(q.keyword)}`);
  if (Number.isFinite(q.productCatId)) args.unshift(`productCatId: ${Math.trunc(q.productCatId)}`);
  return `{ productOfferV2(${args.join(", ")}) { nodes { ${OFFER_FIELDS} } pageInfo { hasNextPage } } }`;
}

export function mapOffer(node, cat) {
  if (!node || node.itemId == null || !node.productName) return null;
  const price = Math.round(num(node.priceMin) || num(node.priceMax));
  if (!price) return null;
  return {
    id: `sp-${node.shopId}-${node.itemId}`,
    platform: "shopee",
    cat,
    brand: str(node.shopName, 120),
    name: str(node.productName),
    price,
    sold: Math.round(num(node.sales)),
    imageUrl: validUrl(node.imageUrl) ? node.imageUrl : "",
    productUrl: validUrl(node.productLink) ? node.productLink : "",
    affiliateUrl: validUrl(node.offerLink) ? node.offerLink : "",
    commissionRate: num(node.commissionRate),
    rating: num(node.ratingStar),
    source: "shopee-api",
  };
}

export async function fetchOffers(env, q, perQuery, fetchImpl = fetch) {
  const data = await shopeeGraphQL(env, offersQuery(q, Math.min(50, perQuery * 2)), fetchImpl);
  const nodes = data?.productOfferV2?.nodes || [];
  return nodes
    .map((n) => mapOffer(n, q.cat))
    .filter(Boolean)
    .sort((a, b) => b.sold - a.sold)
    .slice(0, perQuery);
}

/** Gọi tất cả từ khóa (tối đa 4 request song song), gộp và loại trùng. */
export async function collectShopee(env, queries, { perQuery = 10, fetchImpl = fetch } = {}) {
  const results = await pool(queries, 4, (q) => fetchOffers(env, q, perQuery, fetchImpl));
  const items = [];
  const seen = new Set();
  const errors = [];
  results.forEach((r, i) => {
    const label = queries[i].keyword || `danh mục ${queries[i].productCatId}`;
    if (r.status === "rejected") {
      errors.push(`Shopee "${label}": ${r.reason?.message || r.reason}`);
      return;
    }
    for (const p of r.value) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      items.push(p);
    }
  });
  return { items, errors, requests: queries.length };
}

/**
 * Ảnh của 1 sản phẩm theo mã shop + mã sản phẩm (productOfferV2 lọc theo shopId/itemId).
 * Tham số lọc lấy theo tài liệu Open API, CHƯA kiểm chứng với API thật — nếu Shopee báo lỗi
 * tham số, sửa ở đây.
 */
export function itemImageQuery(shopId, itemId) {
  const shop = String(shopId).replace(/\D/g, "");
  const item = String(itemId).replace(/\D/g, "");
  return `{ productOfferV2(shopId: ${shop}, itemId: ${item}, page: 1, limit: 1) { nodes { itemId shopId imageUrl } } }`;
}

export async function fetchItemImage(env, shopId, itemId, fetchImpl = fetch) {
  const data = await shopeeGraphQL(env, itemImageQuery(shopId, itemId), fetchImpl);
  const node = (data?.productOfferV2?.nodes || []).find((n) => String(n.itemId) === String(itemId));
  return node && validUrl(node.imageUrl) ? node.imageUrl : "";
}

/** Đổi link sản phẩm shopee.vn thường thành link affiliate rút gọn (s.shopee.vn/...). */
export async function generateShortLink(env, originUrl, fetchImpl = fetch) {
  const subIds = String(env.SHOPEE_SUB_ID || "")
    .split(",")
    .map((s) => s.trim().replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean)
    .slice(0, 5);
  const input = `originUrl: ${gqlStr(originUrl)}` + (subIds.length ? `, subIds: ${JSON.stringify(subIds)}` : "");
  const data = await shopeeGraphQL(env, `mutation { generateShortLink(input: { ${input} }) { shortLink } }`, fetchImpl);
  const link = data?.generateShortLink?.shortLink;
  if (!validUrl(link)) throw new Error("Shopee không trả về shortLink");
  return link;
}
