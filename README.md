# Radar Săn Deal

Trang affiliate giới thiệu sản phẩm bán chạy Shopee / TikTok Shop, chạy trên Cloudflare Workers (gói Free).

- **Trang công khai:** https://sale.toandn62.workers.dev
- **Dữ liệu:** sản phẩm, link, ảnh và lịch sử giá được lưu trong Cloudflare KV (`DATA`). Trang công khai đọc dữ liệu qua `/api/products`.

## Sử dụng hằng ngày

1. **Lấy link:** vào affiliate.shopee.vn → *Product Offer*, tick sản phẩm → *Lấy link hàng loạt*, rồi tải file CSV về.
2. **Nhập file:** mở `/admin/` → **Nhập hàng loạt** → chọn file CSV (không cần sửa file).
   - Cách khác là dán danh sách, mỗi dòng một sản phẩm: `Tên | Giá | Link | Link ảnh` (link ảnh không bắt buộc; bấm vào dòng rồi `Ctrl+V` ảnh cũng được).
   - Nhập lại sản phẩm đã có thì được cập nhật, không tạo bản trùng.
   - Danh mục tự nhận theo tên sản phẩm. Sản phẩm không nhận ra thì vào **Khác**, sửa tay được.
3. **Gắn ảnh** (file CSV của Shopee không có ảnh):
   - **Hàng loạt** (khung *Lấy ảnh hàng loạt từ Shopee*): mở trang Shopee đang hiện các sản phẩm, nhấn `Ctrl+A`, `Ctrl+C`, quay lại admin nhấn `Ctrl+V`, rồi bấm **Gắn ảnh**.
   - **Từng sản phẩm:** bấm vào ô ảnh trong danh sách, sau đó dán ảnh (`Ctrl+V`), kéo thả ảnh vào, hoặc chọn ảnh từ máy.
4. **Thêm 1 sản phẩm bằng tay** (ví dụ sản phẩm TikTok): khung **Thêm 1 sản phẩm** trong admin. Ô ảnh nhận `Ctrl+V`.
5. **Sửa / xóa:** ở khung *Sản phẩm trên trang*, tick nhiều sản phẩm rồi bấm **Xóa**.

Nên nhập file **mỗi ngày**. Trang chủ so sánh các lần nhập để tự tạo các mục **Tăng nhanh**, **Vừa giảm giá** và **Mới thêm**. Cần ít nhất 2 ngày nhập thì mới có mục Tăng nhanh và Vừa giảm giá.

## Google (SEO)

Trang đã có sẵn: tiêu đề và mô tả riêng cho từng trang, mỗi danh mục một trang (`/danh-muc/lam-dep`), mỗi sản phẩm một trang (`/san-pham/<tên>.<mã>`), bảng xếp hạng dạng chữ, `/sitemap.xml`, `/robots.txt`, và dữ liệu cấu trúc cho Google. Trang quản trị bị chặn khỏi Google.

Việc cần làm một lần để Google biết tới trang:

1. Vào [Google Search Console](https://search.google.com/search-console) → **Thêm thuộc tính** → chọn **Tiền tố URL** → nhập `https://sale.toandn62.workers.dev/`.
2. Chọn cách xác minh **Thẻ HTML**, chép phần `content="…"` rồi thêm vào `vars` trong `wrangler.jsonc`: `"GOOGLE_SITE_VERIFICATION": "…"`. Deploy, rồi bấm **Xác minh**.
3. Vào mục **Sơ đồ trang web (Sitemaps)** → nhập `sitemap.xml` → **Gửi**.

Khi có tên miền riêng, thêm `"SITE_URL": "https://ten-mien-cua-ban"` vào `vars` để link chuẩn (canonical) và sitemap dùng tên miền đó.

## Deploy

Cần Node.js. Chạy các lệnh trong thư mục dự án:

```bash
npm install                 # lần đầu
npx wrangler login          # đăng nhập Cloudflare (tài khoản toandn62@gmail.com)
npx wrangler whoami         # kiểm tra đúng tài khoản trước khi deploy
npm test                    # chạy test, phải "fail 0"
npm run deploy              # đưa lên https://sale.toandn62.workers.dev
```

- **Mã quản trị:** đặt lần đầu (hoặc đổi) bằng `npx wrangler secret put ADMIN_TOKEN`. Đây là chuỗi ngẫu nhiên dài; không ghi vào file và không gửi cho ai.
- **Trình duyệt tự đăng nhập nhầm tài khoản:** chạy `npx wrangler login --device --browser=false`, rồi nhập mã tại trang Cloudflare hiện ra.
- **File CSV/Excel:** nếu để trong `public/data/` thì không bị đưa lên mạng (đã chặn trong `public/.assetsignore`), vì các file này chứa link và hoa hồng của bạn.
- **Xem log:** `npx wrangler tail`, hoặc Dashboard → Workers → `sale` → Logs.

## Khi được duyệt Shopee Open API

```bash
npx wrangler secret put SHOPEE_APP_ID
npx wrangler secret put SHOPEE_SECRET
```

Sau đó vào `wrangler.jsonc` bật lại lịch chạy: `"crons": ["0 23 * * *", "30 * * * *"]`, rồi deploy. Lịch này gồm job tổng hợp lúc 06:00 giờ VN (tự lấy sản phẩm, tự gắn link) và job tìm ảnh mỗi giờ.

Bấm **Chạy tổng hợp ngay** ở admin để kiểm tra. Các tham số như từ khóa và số sản phẩm nằm ở `vars` trong `wrangler.jsonc` và ở `src/config.js`.

## Chạy thử trên máy

```bash
npm run dev                 # http://localhost:8787 và http://localhost:8787/admin/
```

Mã quản trị khi chạy trên máy nằm trong `.dev.vars` (`ADMIN_TOKEN=`). Dữ liệu chạy thử nằm ở `.wrangler/state`; xóa thư mục này là làm lại từ đầu.

## Cấu trúc

```
public/index.html        trang công khai (máy chủ chèn sẵn nội dung vào trước khi gửi, xem src/seo.js)
public/admin/index.html  trang quản trị
src/index.js             router: trang tĩnh, /api/products, /img/<hash>, cron
src/seo.js, slug.js      trang cho Google: /, /danh-muc/…, /san-pham/…, sitemap.xml, robots.txt
src/admin.js             API quản trị (/api/admin/*, cần "Authorization: Bearer <ADMIN_TOKEN>")
src/importer.js          đọc CSV / danh sách dán
src/categories.js        tự phân loại danh mục theo từ khóa trong tên
src/catalog.js           ghép sản phẩm + link + ảnh → danh sách trang chủ
src/trends.js            mục Tăng nhanh / Vừa giảm giá / Mới thêm
src/uploads.js           ảnh tải lên từ admin (lưu KV, phục vụ /img/<hash>)
src/job.js, shopee.js, links.js, images.js   phần dùng Shopee Open API (chờ duyệt)
test/                    npm test
```

Khi đổi nhãn hoặc định dạng dữ liệu trang chủ, tăng `CATALOG_VERSION` trong `src/catalog.js` để danh sách đã lưu tự ghép lại sau khi deploy.
