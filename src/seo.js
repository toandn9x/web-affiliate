// Trang cho Google (SEO): HTML có sẵn nội dung ngay từ máy chủ, không phải chờ JavaScript.
//   /                       trang chủ: index.html + tiêu đề/mô tả/dữ liệu cấu trúc + danh sách nhúng sẵn + bảng xếp hạng
//   /danh-muc/<slug>        cùng giao diện, chọn sẵn danh mục, tiêu đề/mô tả/H1 riêng
//   /san-pham/<slug>.<id>   trang riêng từng sản phẩm (dựng hoàn toàn ở máy chủ)
//   /sitemap.xml /robots.txt
// Chỉ đọc catalog đã ghép sẵn trong KV (1 lần đọc + 1 lần parse) — không gọi Shopee, không ghi gì.

import { readCatalogText } from "./catalog.js";
import { categoryPaths } from "./slug.js";

export const SITE_NAME = "Radar Săn Deal";
export const ALL = "Tất cả";
const HOME_TITLE = `Sản phẩm bán chạy nhất Shopee, TikTok Shop | ${SITE_NAME}`;
const HTML_HEADERS = { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" };
const RANK_SIZE = 20;
const RELATED_SIZE = 12;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const vnd = (n) => (Math.round(+n) || 0).toLocaleString("vi-VN");
const validUrl = (u) => /^https?:\/\//i.test(String(u || ""));
const platName = (p) => (p === "tiktok" ? "TikTok Shop" : "Shopee");
const bySold = (list) => [...list].sort((a, b) => (b.sold || 0) - (a.sold || 0));
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;
const lowerFirst = (s) => String(s || "").charAt(0).toLowerCase() + String(s || "").slice(1);
// "Điện tử & Phụ kiện" → "điện tử & phụ kiện", giữ chữ viết tắt như FMCG (giống trang chủ)
const catLower = (c) => String(c).replace(/[^\s/]+/g, (w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase()));

/** Cắt chữ ở ranh giới từ, thêm "…" */
export function shorten(s, max) {
  s = String(s || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,.;:–-]+$/, "") + "…";
}

function siteUrl(env, url) {
  return String(env.SITE_URL || url.origin).replace(/\/+$/, "");
}

function catPathsOf(catalog) {
  return catalog.meta?.catPaths || categoryPaths(catalog.meta?.categories || []);
}

function headTags({ title, description, canonical, image, type = "website", env, robots, graph }) {
  return [
    `<meta name="description" content="${esc(description)}">`,
    robots ? `<meta name="robots" content="${esc(robots)}">` : "",
    canonical ? `<link rel="canonical" href="${esc(canonical)}">` : "",
    `<meta property="og:site_name" content="${esc(SITE_NAME)}">`,
    `<meta property="og:locale" content="vi_VN">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    canonical ? `<meta property="og:url" content="${esc(canonical)}">` : "",
    validUrl(image) ? `<meta property="og:image" content="${esc(image)}">` : "",
    `<meta name="twitter:card" content="${validUrl(image) ? "summary_large_image" : "summary"}">`,
    env.GOOGLE_SITE_VERIFICATION ? `<meta name="google-site-verification" content="${esc(env.GOOGLE_SITE_VERIFICATION)}">` : "",
    graph ? jsonLd({ "@context": "https://schema.org", "@graph": graph }) : "",
  ].filter(Boolean).join("\n");
}

/** Bảng xếp hạng dạng chữ (có liên kết tới trang từng sản phẩm). Trang chủ vẽ lại y hệt khi đổi danh mục — xem rankingHTML trong public/index.html. */
export function rankingHTML(list, cat) {
  if (!list.length) return "";
  const top = list.slice(0, RANK_SIZE);
  const title = `Bảng xếp hạng${cat && cat !== ALL ? " " + cat : ""}: top ${top.length} bán chạy nhất`;
  return `<section class="wrap rankbox" aria-labelledby="rankTitle"><h2 id="rankTitle">${esc(title)}</h2><ol class="ranklist">` +
    top.map((p) =>
      `<li><a href="${esc(p.path)}">${esc(p.name)}</a><span class="rmeta num">${p.price > 0 ? "₫" + vnd(p.price) + " · " : ""}Đã bán ${vnd(p.sold)}</span></li>`,
    ).join("") +
    "</ol></section>";
}

/* ---------- Mẫu trang chủ (public/index.html, đọc qua ASSETS, nhớ trong isolate) ---------- */
const templates = new WeakMap();
async function homeTemplate(env, url) {
  const key = env.ASSETS;
  if (key && templates.has(key)) return templates.get(key);
  const res = await env.ASSETS.fetch(new Request(new URL("/", url)));
  const text = res.ok ? await res.text() : "";
  if (key && text.includes("<!--seo:head-->")) templates.set(key, text);
  return text;
}
// Thay nội dung giữa thẻ mở/đóng (dùng hàm thay thế để ký tự $ trong tên sản phẩm không bị hiểu sai)
const fill = (html, re, inner) => html.replace(re, (_, open, close) => open + inner + close);
const mark = (html, name, inner) => html.replace(`<!--seo:${name}-->`, () => inner);

async function listPage(env, url, text, catalog, cat) {
  const tpl = await homeTemplate(env, url);
  const base = siteUrl(env, url);
  const meta = catalog.meta || {};
  const products = catalog.products || [];
  const catPaths = catPathsOf(catalog);
  const cats = meta.categories || [];
  const list = bySold(cat ? products.filter((p) => p.cat === cat) : products);
  const canonical = base + (cat ? catPaths[cat] : "/");
  const period = meta.periodText ? " " + meta.periodText : "";
  const priceLabel = lowerFirst(meta.priceLabel || "Giá tham khảo");
  const lowered = cats.filter((c) => c !== "Khác").map(catLower); // "…thực phẩm và khác" nghe lạ → không liệt kê nhóm Khác
  const catText = lowered.length > 1 ? lowered.slice(0, -1).join(", ") + " và " + lowered[lowered.length - 1] : lowered[0] || "nhiều nhóm hàng";

  let title, description, lede, h1 = null;
  if (cat) {
    title = `${cat}: ${list.length} sản phẩm bán chạy nhất Shopee, TikTok Shop | ${SITE_NAME}`;
    const names = list.slice(0, 3).map((p) => shorten(p.name, 40)).join("; ");
    description = shorten(`Top ${list.length} sản phẩm ${catLower(cat)} bán chạy nhất trên Shopee, TikTok Shop${names ? ": " + names : ""}. Xếp theo số đã bán, kèm giá tham khảo.`, 160);
    lede = `${list.length} sản phẩm ${catLower(cat)} bán chạy nhất trên Shopee và TikTok Shop — xếp theo số lượng đã bán${period}, kèm ${priceLabel}.`;
    h1 = `Sản phẩm <em>${esc(cat)}</em> bán chạy nhất trên Shopee &amp; TikTok Shop`;
  } else {
    title = HOME_TITLE;
    description = shorten(`${products.length} sản phẩm bán chạy nhất trên Shopee và TikTok Shop thuộc ${catText}. Xếp theo số lượng đã bán, kèm giá tham khảo và link mua nhanh.`, 160);
    lede = `${products.length} sản phẩm bán chạy nhất thuộc ${catText} — xếp theo số lượng đã bán${period}, kèm ${priceLabel}.`;
  }
  const image = list.find((p) => validUrl(p.imageUrl))?.imageUrl;
  const itemList = {
    "@type": "ItemList",
    name: cat ? `Sản phẩm ${cat} bán chạy nhất` : "Sản phẩm bán chạy nhất",
    itemListElement: list.slice(0, RANK_SIZE).map((p, i) => ({ "@type": "ListItem", position: i + 1, url: base + p.path, name: p.name })),
  };
  const graph = cat
    ? [{ "@type": "CollectionPage", name: title, url: canonical, inLanguage: "vi" },
       { "@type": "BreadcrumbList", itemListElement: [
         { "@type": "ListItem", position: 1, name: "Trang chủ", item: base + "/" },
         { "@type": "ListItem", position: 2, name: cat, item: canonical }] },
       itemList]
    : [{ "@type": "WebSite", name: SITE_NAME, url: base + "/", inLanguage: "vi" }, itemList];

  let html = tpl.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`);
  html = mark(html, "head", headTags({ title, description, canonical, image, env, graph }));
  if (h1) html = fill(html, /(<h1 id="heroTitle">)[\s\S]*?(<\/h1>)/, h1);
  if (meta.kicker) html = fill(html, /(<p class="kicker" id="heroKicker">)[\s\S]*?(<\/p>)/, esc(meta.kicker));
  html = fill(html, /(<p class="lede" id="heroLede">)[\s\S]*?(<\/p>)/, esc(lede));
  html = fill(html, /(<b class="num" id="factTotal">)[\s\S]*?(<\/b>)/, vnd(products.length));
  html = fill(html, /(<b class="num" id="factSold">)[\s\S]*?(<\/b>)/, vnd(products.reduce((s, p) => s + (p.sold || 0), 0)));
  html = mark(html, "ranking", rankingHTML(list, cat || ALL));
  html = mark(html, "footcats", cats.map((c) =>
    `<li><a class="foot-link" href="${esc(catPaths[c])}" data-foot-cat="${esc(c)}">${esc(c)}</a></li>`).join(""));
  // Danh sách nhúng sẵn: trang vẽ ngay, khỏi gọi /api/products lần nữa. "<" → \u003c để tên sản phẩm không đóng được thẻ script.
  html = mark(html, "data",
    `<script id="catalogData" type="application/json">${text.replace(/</g, "\\u003c")}</script>` +
    `<script id="pageData" type="application/json">${JSON.stringify({ cat: cat || ALL }).replace(/</g, "\\u003c")}</script>`);
  return { body: html, status: 200, headers: HTML_HEADERS };
}

/* ---------- Trang sản phẩm ---------- */
const PAGE_CSS = `:root{--ink:#1a1713;--ink2:#3d3831;--muted:#71695d;--line:#e5e0d6;--bg:#f6f4ef;--card:#fff;--tint:#f1ede4;--accent:#c23a17;--accent-dark:#a02f11;--up:#1d7648;--stage:#f8f5ef}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:"Be Vietnam Pro",system-ui,-apple-system,sans-serif;line-height:1.55;font-size:16px;-webkit-font-smoothing:antialiased}
a{color:inherit}img{max-width:100%}.num{font-variant-numeric:tabular-nums}
.wrap{max-width:1180px;margin:0 auto;padding:0 16px}@media(min-width:768px){.wrap{padding:0 28px}}
.top{background:rgba(246,244,239,.94);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5;backdrop-filter:blur(8px)}
.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:60px}
.logo{font-weight:800;font-size:1.15rem;letter-spacing:-.02em;text-decoration:none}.logo i{font-style:normal;color:var(--accent)}
.toplink{font-size:.9rem;font-weight:600;color:var(--ink2);text-decoration:none}.toplink:hover{color:var(--accent)}
.crumbs{font-size:.85rem;color:var(--muted);margin:18px 0 14px;overflow-wrap:anywhere}.crumbs a{color:var(--ink2)}.crumbs a:hover{color:var(--accent)}
.prod{display:grid;gap:20px;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:16px;overflow:hidden}
@media(min-width:768px){.prod{grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:32px;padding:24px}}
.pimg{background:var(--stage);border-radius:14px;aspect-ratio:1/1;display:flex;align-items:center;justify-content:center;overflow:hidden}
.pimg img{width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply}.pimg .noimg{color:var(--muted);font-weight:600}
.shop{margin:0 0 4px;font-size:.85rem;font-weight:700;color:var(--accent);overflow-wrap:anywhere}
h1{margin:0 0 12px;font-size:clamp(1.25rem,3.4vw,1.75rem);line-height:1.3;letter-spacing:-.015em;overflow-wrap:anywhere}
.price{margin:0 0 4px;font-size:2rem;font-weight:800;letter-spacing:-.02em}.price.none{font-size:1.2rem}
.pnote{margin:0 0 16px;font-size:.82rem;color:var(--muted)}
.facts{list-style:none;margin:0 0 16px;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.facts li{background:var(--tint);border-radius:99px;padding:6px 12px;font-size:.85rem}
.trend{margin:0 0 6px;font-size:.9rem;color:var(--up);font-weight:600}
.cta{display:flex;align-items:center;justify-content:center;min-height:52px;border-radius:99px;background:var(--accent);color:#fff;font-weight:700;text-decoration:none;font-size:1.02rem;margin:16px 0 10px}
.cta:hover{background:var(--accent-dark)}.cta.off{background:var(--tint);color:var(--muted)}
.disc{font-size:.8rem;color:var(--muted);margin:0}
.box{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:18px 20px;margin-top:18px}
.box h2{margin:0 0 8px;font-size:1.15rem;letter-spacing:-.01em}.box p{margin:0 0 8px;color:var(--ink2)}
.rgrid{list-style:none;margin:8px 0 0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
@media(min-width:700px){.rgrid{grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}}
.rgrid a{display:block;text-decoration:none;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;height:100%}
.rgrid a:hover{border-color:var(--accent)}
.rgrid .ri{display:block;aspect-ratio:1/1;background:var(--stage)}.rgrid .ri img{width:100%;height:100%;object-fit:contain;mix-blend-mode:multiply;display:block}
.rgrid .rn{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.86rem;font-weight:600;line-height:1.35;margin:8px 10px 2px;min-height:2.7em}
.rgrid .rp{display:block;font-size:.86rem;font-weight:800;color:var(--accent);margin:0 10px 10px}
.more{display:inline-block;margin-top:12px;font-weight:700;color:var(--accent)}
footer{margin-top:28px;border-top:1px solid var(--line);padding:22px 0 30px;font-size:.88rem;color:var(--muted)}
footer nav{display:flex;flex-wrap:wrap;gap:6px 16px;margin-bottom:10px}footer a{color:var(--ink2)}footer a:hover{color:var(--accent)}`;

function pageShell({ title, head, body, catalog }) {
  const catPaths = catPathsOf(catalog);
  const cats = catalog.meta?.categories || [];
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<title>${esc(title)}</title>
${head}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${PAGE_CSS}</style>
</head>
<body>
<header class="top"><div class="wrap"><a class="logo" href="/">${esc(SITE_NAME)}<i>.</i></a><a class="toplink" href="/">Xem tất cả sản phẩm →</a></div></header>
<main class="wrap">
${body}
</main>
<footer><div class="wrap">
<nav aria-label="Danh mục">${cats.map((c) => `<a href="${esc(catPaths[c])}">${esc(c)}</a>`).join("")}</nav>
<p>Giá và lượt bán là số liệu tham khảo, có thể thay đổi trên sàn. ${esc(SITE_NAME)} có thể nhận hoa hồng khi bạn mua qua liên kết trên trang — giá bạn trả không đổi.</p>
</div></footer>
</body>
</html>`;
}

function productPage(env, url, catalog, p) {
  const base = siteUrl(env, url);
  const products = catalog.products || [];
  const catPaths = catPathsOf(catalog);
  const catPath = catPaths[p.cat] || "/";
  const canonical = base + p.path;
  const sorted = bySold(products);
  const inCat = sorted.filter((x) => x.cat === p.cat);
  const rank = sorted.indexOf(p) + 1;
  const catRank = inCat.indexOf(p) + 1;
  const plat = platName(p.platform);
  const hasPrice = p.price > 0;
  const short = shorten(p.name, 60);

  const title = hasPrice ? `${short} – ₫${vnd(p.price)} | ${SITE_NAME}` : `${short} | ${SITE_NAME}`;
  const description = shorten(
    `${shorten(p.name, 90)}${hasPrice ? `: giá tham khảo ₫${vnd(p.price)}` : ""} trên ${plat}, đã bán ${vnd(p.sold)}. ` +
      `Hạng #${catRank} nhóm ${p.cat}. Xem ảnh, so sánh giá và link mua nhanh.`, 160);

  // So với mức giá giữa (trung vị) của nhóm — thông tin riêng của trang này, không có trên sàn
  const prices = inCat.map((x) => x.price).filter((v) => v > 0).sort((a, b) => a - b);
  let priceCompare = "";
  if (hasPrice && prices.length >= 3) {
    const mid = prices.length % 2 ? prices[(prices.length - 1) / 2] : Math.round((prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2);
    const diff = Math.round(((p.price - mid) / mid) * 100);
    priceCompare = diff === 0
      ? `Giá ngang mức giá giữa của ${prices.length} sản phẩm ${catLower(p.cat)} trong danh sách (₫${vnd(mid)}).`
      : `Giá ${diff < 0 ? "thấp" : "cao"} hơn ${Math.abs(diff)}% so với mức giá giữa của ${prices.length} sản phẩm ${catLower(p.cat)} trong danh sách (₫${vnd(mid)}).`;
  }
  const trends = [];
  if (p.gain > 0) trends.push(`▲ Đang tăng nhanh: bán thêm ${vnd(p.gain)} trong ${p.gainDays > 1 ? p.gainDays + " ngày" : "1 ngày"} gần đây`);
  if (p.dropPct > 0 && p.dropFrom > p.price) trends.push(`▼ Vừa giảm ${p.dropPct}% so với giá cao nhất 7 ngày gần đây (₫${vnd(p.dropFrom)})`);
  if (p.isNew) trends.push("Mới có mặt trong danh sách ở lần cập nhật gần nhất");

  let related = inCat.filter((x) => x !== p);
  if (related.length < 4) related = related.concat(sorted.filter((x) => x !== p && x.cat !== p.cat));
  related = related.slice(0, RELATED_SIZE);

  const img = validUrl(p.imageUrl) ? p.imageUrl : "";
  const graph = [{
    "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "Trang chủ", item: base + "/" },
      { "@type": "ListItem", position: 2, name: p.cat, item: base + catPath },
      { "@type": "ListItem", position: 3, name: p.name, item: canonical }],
  }];
  if (hasPrice) {
    graph.push({
      "@type": "Product", name: p.name, url: canonical, description, category: p.cat, ...(img ? { image: [img] } : {}),
      offers: {
        "@type": "Offer", url: canonical, price: String(p.price), priceCurrency: "VND", availability: "https://schema.org/InStock",
        ...(p.brand ? { seller: { "@type": "Organization", name: p.brand } } : {}),
      },
    });
  }

  const cta = validUrl(p.affiliateUrl)
    ? `<a class="cta" href="${esc(p.affiliateUrl)}" target="_blank" rel="sponsored nofollow noopener">Xem deal trên ${plat} ↗</a>`
    : `<span class="cta off">Đang cập nhật link deal</span>`;
  const body = `<nav class="crumbs" aria-label="Đường dẫn"><a href="/">Trang chủ</a> › <a href="${esc(catPath)}">${esc(p.cat)}</a> › <span>${esc(short)}</span></nav>
<article class="prod">
<div class="pimg">${img ? `<img src="${esc(img)}" alt="${esc(p.name)}" width="600" height="600" fetchpriority="high" referrerpolicy="no-referrer">` : `<span class="noimg">${esc(p.cat)}</span>`}</div>
<div class="pinfo">
<p class="shop">${esc(p.brand ? p.brand + " · " : "")}${plat}</p>
<h1>${esc(p.name)}</h1>
<p class="price num${hasPrice ? "" : " none"}">${hasPrice ? "₫" + vnd(p.price) : "Xem giá trên sàn"}</p>
<p class="pnote">Giá tham khảo — giá trên sàn có thể thay đổi theo voucher và phân loại.</p>
<ul class="facts num"><li>Đã bán <b>${vnd(p.sold)}</b></li><li>Hạng <b>#${rank}</b> toàn danh sách</li><li>Hạng <b>#${catRank}</b> nhóm ${esc(p.cat)}</li></ul>
${trends.map((t) => `<p class="trend">${esc(t)}</p>`).join("\n")}
${cta}
<p class="disc">Bấm nút sẽ mở sản phẩm trên ${plat} ở tab mới. ${esc(SITE_NAME)} có thể nhận hoa hồng khi bạn mua qua liên kết này, giá bạn trả không đổi.</p>
</div>
</article>
<section class="box"><h2>Vì sao sản phẩm này có trong danh sách?</h2>
<p>Đứng <b>#${rank}</b> toàn danh sách và <b>#${catRank}/${inCat.length}</b> trong nhóm <a href="${esc(catPath)}">${esc(p.cat)}</a> theo số lượng đã bán trên ${plat} (${vnd(p.sold)} sản phẩm).${hasPrice ? ` Giá tham khảo ₫${vnd(p.price)}.` : ""}</p>
${priceCompare ? `<p>${esc(priceCompare)}</p>` : ""}
</section>
${related.length ? `<section class="box"><h2>${esc(p.cat)} bán chạy khác</h2><ul class="rgrid">${related.map((r) =>
    `<li><a href="${esc(r.path)}"><span class="ri">${validUrl(r.imageUrl) ? `<img src="${esc(r.imageUrl)}" alt="" width="300" height="300" loading="lazy" referrerpolicy="no-referrer">` : ""}</span><span class="rn">${esc(r.name)}</span><span class="rp num">${r.price > 0 ? "₫" + vnd(r.price) : "Xem giá"}</span></a></li>`).join("")}</ul>
<a class="more" href="${esc(catPath)}">Xem tất cả ${inCat.length} sản phẩm ${esc(catLower(p.cat))} →</a></section>` : ""}`;

  const head = headTags({ title, description, canonical, image: img, type: "product", env, graph });
  return { body: pageShell({ title, head, body, catalog }), status: 200, headers: HTML_HEADERS };
}

function notFound(env, url, catalog) {
  const title = `Không tìm thấy trang | ${SITE_NAME}`;
  const body = `<section class="box" style="margin-top:28px"><h1>Không tìm thấy trang này</h1>
<p>Sản phẩm có thể đã được gỡ khỏi danh sách. Xem các sản phẩm bán chạy khác:</p>
<p><a class="more" href="/">← Về trang chủ</a></p></section>`;
  const head = headTags({ title, description: "Trang không tồn tại.", env, robots: "noindex" });
  return { body: pageShell({ title, head, body, catalog }), status: 404, headers: { ...HTML_HEADERS, "cache-control": "no-store" } };
}

function sitemap(env, url, catalog) {
  const base = siteUrl(env, url);
  const day = String(catalog.generatedAt || "").slice(0, 10);
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(day) ? `<lastmod>${day}</lastmod>` : "";
  const catPaths = catPathsOf(catalog);
  const urls = [`<url><loc>${esc(base)}/</loc>${lastmod}</url>`]
    .concat((catalog.meta?.categories || []).map((c) => `<url><loc>${esc(base + catPaths[c])}</loc>${lastmod}</url>`))
    .concat(bySold(catalog.products || []).map((p) => `<url><loc>${esc(base + p.path)}</loc></url>`));
  return {
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
    status: 200,
    headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" },
  };
}

function robots(env, url) {
  const base = siteUrl(env, url);
  return new Response(`User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}

const permanent = (url, path) => Response.redirect(new URL(path + url.search, url).href, 301);

// Nhớ trong isolate: catalog đã parse + trang đã dựng. Danh sách không đổi (cùng chuỗi JSON) thì trả lại trang cũ,
// không parse/dựng lại → mỗi lượt xem gần như không tốn CPU dù nhiều sản phẩm. Danh sách đổi → bỏ hết, dựng lại.
const MEMO_PAGES = 300;
let memo = { text: null, catalog: null, pages: new Map() };
function catalogOf(text) {
  if (memo.text !== text) memo = { text, catalog: JSON.parse(text), pages: new Map() };
  return memo.catalog;
}
function remember(key, page) {
  if (memo.pages.size >= MEMO_PAGES) memo.pages.delete(memo.pages.keys().next().value);
  memo.pages.set(key, page);
}
const toResponse = (page) => new Response(page.body, { status: page.status, headers: page.headers });

/** Trả về Response cho các trang SEO; null = không phải trang SEO (để phần khác xử lý). */
export async function handleSeo(request, env, url) {
  const path = url.pathname;
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (path === "/robots.txt") return robots(env, url);
  const isCat = path.startsWith("/danh-muc/");
  const isProduct = path.startsWith("/san-pham/");
  if (path !== "/" && path !== "/sitemap.xml" && !isCat && !isProduct) return null;
  if ((isCat || isProduct) && path.length > 11 && path.endsWith("/")) return permanent(url, path.replace(/\/+$/, ""));

  let text, catalog;
  try {
    text = await readCatalogText(env);
    catalog = catalogOf(text);
  } catch (err) {
    // KV lỗi: trang chủ vẫn mở được (trang tự gọi /api/products), các trang khác báo lỗi tạm thời
    if (path === "/") return env.ASSETS.fetch(request);
    return new Response("Tạm thời không tải được dữ liệu, thử lại sau ít phút.", { status: 503, headers: { "retry-after": "60" } });
  }

  const key = `${path}\n${siteUrl(env, url)}\n${env.GOOGLE_SITE_VERIFICATION || ""}`;
  const hit = memo.pages.get(key);
  if (hit) return toResponse(hit);

  let page;
  if (path === "/sitemap.xml") page = sitemap(env, url, catalog);
  else if (path === "/") page = await listPage(env, url, text, catalog, null);
  else if (isCat) {
    const entry = Object.entries(catPathsOf(catalog)).find(([, p]) => p === path);
    page = entry ? await listPage(env, url, text, catalog, entry[0]) : notFound(env, url, catalog);
  } else {
    let rest = "";
    try { rest = decodeURIComponent(path.slice("/san-pham/".length)); } catch { /* địa chỉ hỏng → 404 */ }
    const id = rest.slice(rest.lastIndexOf(".") + 1);
    const p = id ? (catalog.products || []).find((x) => x.id === id) : null;
    if (p && p.path && p.path !== path) return permanent(url, p.path); // tên sản phẩm đổi → địa chỉ mới
    page = p && p.path ? productPage(env, url, catalog, p) : notFound(env, url, catalog);
  }
  // Mẫu trang chưa đọc được (lỗi tạm): không nhớ, trả trang tĩnh gốc (trang tự tải /api/products)
  if (!page.body) return env.ASSETS.fetch(new Request(new URL("/", url)));
  remember(key, page);
  return toResponse(page);
}
