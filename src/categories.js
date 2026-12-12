// Tự phân loại sản phẩm vào danh mục của web theo từ khóa trong tên (và tên danh mục
// Shopee nếu file CSV có cột đó). Muốn thêm/bớt từ khóa hoặc thêm danh mục mới: sửa
// CATEGORY_KEYWORDS bên dưới — danh mục mới tự hiện thành bộ lọc trên trang.
//
// Cách chấm: so khớp nguyên cụm, không phân biệt hoa thường, GIỮ DẤU (để "kèm" ≠ "kem",
// "giấy" ≠ "giày", "sơn" ≠ "son"); chấp nhận cả hai kiểu bỏ dấu "hoá"/"hóa". Tên viết không
// dấu thì so khớp không dấu. Danh mục có cụm khớp DÀI nhất thắng, nên "kem đánh răng"
// (3 từ, Bách hóa) thắng "kem" (1 từ, Làm đẹp), "sữa rửa mặt" (Làm đẹp) thắng "sữa" (Bách hóa).

export const FALLBACK_CATEGORY = "Khác";

export const CATEGORY_KEYWORDS = {
  "Làm đẹp": [
    "sắc đẹp", "mỹ phẩm", "làm đẹp", "trang điểm", "chăm sóc da", "skincare", "makeup",
    "tẩy trang", "nước tẩy trang", "dầu tẩy trang", "bông tẩy trang", "micellar", "sữa rửa mặt", "rửa mặt", "cleanser",
    "kem chống nắng", "sữa chống nắng", "xịt chống nắng", "chống nắng", "sunscreen",
    "serum", "tinh chất", "toner", "nước hoa hồng", "kem dưỡng", "dưỡng ẩm", "dưỡng da", "dưỡng trắng", "dưỡng thể",
    "mặt nạ", "tẩy tế bào chết", "trị mụn", "kem trị mụn", "retinol", "xịt khoáng", "kem",
    "son", "son môi", "son kem", "son dưỡng", "phấn", "phấn nước", "phấn phủ", "cushion", "kem nền", "che khuyết điểm",
    "mascara", "kẻ mắt", "kẻ mí", "chì kẻ mày", "má hồng", "sơn móng", "nail",
    "nước hoa", "body mist", "khử mùi", "lăn khử mùi", "xịt khử mùi",
    "sữa tắm", "dầu gội", "dầu xả", "ủ tóc", "dưỡng tóc", "nhuộm tóc", "sáp vuốt tóc", "gel vuốt tóc",
  ],
  "Thời trang": [
    "thời trang", "thời trang nam", "thời trang nữ", "giày dép", "túi ví", "phụ kiện thời trang",
    "áo", "quần", "váy", "đầm", "chân váy", "áo thun", "áo phông", "áo polo", "áo sơ mi", "sơ mi", "áo khoác",
    "hoodie", "sweater", "áo len", "cardigan", "blazer", "vest", "croptop", "áo lót", "quần lót", "đồ lót", "bra",
    "quần jean", "quần jeans", "jeans", "quần short", "quần âu", "quần tây", "legging",
    "đồ bộ", "bộ đồ", "đồ ngủ", "bộ mặc nhà", "mặc nhà", "pijama", "pyjama", "váy ngủ", "đầm ngủ",
    "giày", "giày thể thao", "dép", "sandal", "sneaker", "boot", "guốc",
    "túi", "túi xách", "balo", "ví da", "ví nam", "ví nữ", "thắt lưng", "mũ", "nón", "kính mát", "tất", "khăn choàng",
    "trang sức", "dây chuyền", "bông tai", "vòng tay", "nhẫn bạc", "đồng hồ", "unisex", "oversize", "boxy",
    "kẹp tóc", "cài tóc", "dán tóc", "băng đô", "buộc tóc", "dây buộc tóc", "chun buộc tóc",
  ],
  "Bách hóa/FMCG": [
    "bách hóa", "bách hóa online", "thực phẩm", "đồ uống", "đồ ăn", "ăn vặt",
    "nước mắm", "nước tương", "xì dầu", "dầu ăn", "dầu hào", "tương ớt", "tương cà", "xốt", "sốt", "phô mai",
    "bột ngọt", "hạt nêm", "gia vị", "muối", "đường cát", "đường phèn", "gạo",
    "mì gói", "mì tươi", "mì ăn liền", "mì ly", "phở ăn liền", "cháo ăn liền", "bún khô", "miến dong",
    "bánh", "bánh quy", "bánh kẹo", "kẹo dẻo", "kẹo mút", "snack", "hạt", "hạt điều", "ngũ cốc", "yến mạch",
    "cà phê", "cafe", "trà", "trà sữa", "trà xanh", "nước ngọt", "nước uống", "nước khoáng", "nước suối", "thùng bia", "bia lon",
    "sữa", "sữa tươi", "sữa chua", "sữa bột", "sữa hạt", "sữa đặc", "kem que",
    "xúc xích", "cá hộp", "đồ hộp", "thịt hộp",
    "nước giặt", "bột giặt", "nước xả vải", "nước rửa chén", "nước lau sàn", "nước tẩy",
    "giấy vệ sinh", "khăn giấy", "khăn giấy rút", "giấy ăn", "giấy ăn rút", "giấy rút", "khăn ướt", "kem đánh răng", "bàn chải", "bàn chải đánh răng", "nước súc miệng",
    "bỉm", "tã dán", "tã quần", "khẩu trang",
    "chân gà", "chân gà rút xương", "khô gà", "khô bò", "bánh tráng", "rong biển", "đồ ăn vặt",
  ],
  "Điện tử & Phụ kiện": [
    "điện thoại", "phụ kiện điện thoại", "iphone", "samsung", "xiaomi", "oppo", "ipad", "máy tính bảng", "laptop", "máy tính",
    "ốp lưng", "ốp điện thoại", "kính cường lực", "cường lực", "dán màn hình", "miếng dán màn hình", "giá đỡ điện thoại",
    "sạc", "củ sạc", "sạc nhanh", "sạc dự phòng", "pin dự phòng", "cáp sạc", "dây sạc", "cáp", "type c", "lightning",
    "tai nghe", "tai nghe bluetooth", "airpods", "loa", "loa bluetooth", "micro", "mic", "thu âm",
    "bàn phím", "bàn phím cơ", "keyboard", "chuột", "chuột không dây", "mouse", "lót chuột", "gaming", "hotswap", "switch",
    "quạt tản nhiệt", "tản nhiệt", "webcam", "camera", "camera wifi", "thẻ nhớ", "usb", "ổ cứng", "router", "wifi",
    "đồng hồ thông minh", "smartwatch", "vòng đeo tay thông minh", "bluetooth", "máy ảnh",
  ],
  "Nhà cửa & Đời sống": [
    "nhà cửa", "đời sống", "gia dụng", "đồ gia dụng", "nhà bếp", "dụng cụ nhà bếp",
    "nồi", "chảo", "nồi chiên", "nồi chiên không dầu", "nồi cơm điện", "ấm siêu tốc", "máy xay", "máy xay sinh tố", "máy ép",
    "bình giữ nhiệt", "bình nước", "hộp đựng", "hộp cơm", "dao", "thớt", "cốc", "ly", "chén", "bát", "đũa",
    "kệ", "giá để", "móc treo", "móc quần áo", "giá phơi", "tủ", "thùng rác", "túi rác", "túi đựng rác", "cây lau nhà", "lau nhà", "chổi", "máy hút bụi",
    "đèn", "đèn ngủ", "đèn led", "quạt", "quạt mini", "quạt tích điện", "quạt cầm tay",
    "gối", "chăn", "ga giường", "ga gối", "nệm", "rèm", "thảm", "khăn tắm",
    "tinh dầu", "nến thơm", "sáp thơm", "máy khuếch tán", "khuếch tán", "decor", "trang trí",
  ],
};

export function norm(s) {
  return String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Dấu thanh (huyền, sắc, ngã, hỏi, nặng) tách khỏi chữ và gắn vào cuối từ, nên "hoá" và "hóa"
// cùng thành "hoa1", còn "kèm" (kem2) khác "kem", "giấy" (giây1) khác "giày" (giay2).
const TONES = { "̀": "2", "́": "1", "̃": "4", "̉": "3", "̣": "5" };
const TONE_RE = /[̣̀́̃̉]/g;

export function canon(s) {
  return String(s ?? "")
    .normalize("NFD")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()
    .replace(/[^ ]+/g, (word) => {
      let tone = "";
      const base = word.replace(TONE_RE, (m) => { tone = TONES[m]; return ""; }); // dấu cuối cùng trong từ được giữ
      return base + tone;
    })
    .normalize("NFC"); // ghép lại chữ (â, ơ, ư…) — dấu cách/chữ số cuối từ không ghép nên như làm từng từ
}

// Bảng tra: cụm từ (đã chuẩn hóa) → các danh mục chứa nó. Thay vì thử lần lượt ~300 cụm với mỗi tên
// sản phẩm, classify() chỉ tra các cụm 1…maxWords từ liên tiếp có trong tên (nhanh ~10 lần, kết quả như cũ).
const CATS = Object.keys(CATEGORY_KEYWORDS);
const compile = (fn) => {
  const lookup = new Map();
  const prefixes = new Set(); // "nồi", "nồi chiên", "nồi chiên không"… → cụm không phải đầu từ khóa nào thì thôi nối thêm
  CATS.forEach((cat, ci) => {
    for (const text of new Set(CATEGORY_KEYWORDS[cat].map(fn).filter(Boolean))) {
      const parts = text.split(" ");
      parts.forEach((_, k) => prefixes.add(parts.slice(0, k + 1).join(" ")));
      if (!lookup.has(text)) lookup.set(text, []);
      lookup.get(text).push({ ci, words: parts.length });
    }
  });
  return { lookup, prefixes };
};
const COMPILED = { accented: compile(canon), plain: compile(norm) };

/** Trả tên danh mục khớp nhất, hoặc null nếu không nhận ra. */
export function classify(text) {
  // Tên có dấu → so khớp giữ dấu; tên viết không dấu (vd. lấy từ URL) → so khớp không dấu.
  const accented = /[^\x00-\x7F]/.test(String(text ?? ""));
  const { lookup, prefixes } = accented ? COMPILED.accented : COMPILED.plain;
  const tokens = (accented ? canon(text) : norm(text)).split(" ").filter(Boolean);
  // Điểm mỗi danh mục = cụm khớp dài nhất × 100 + tổng số từ của các cụm khớp (mỗi cụm tính 1 lần)
  const longest = new Array(CATS.length).fill(0);
  const total = new Array(CATS.length).fill(0);
  const seen = new Set();
  for (let i = 0; i < tokens.length; i++) {
    let gram = "";
    for (let n = 1; i + n <= tokens.length; n++) {
      gram = n === 1 ? tokens[i] : gram + " " + tokens[i + n - 1];
      if (!prefixes.has(gram)) break;
      const hits = lookup.get(gram);
      if (!hits || seen.has(gram)) continue;
      seen.add(gram);
      for (const { ci, words } of hits) {
        if (words > longest[ci]) longest[ci] = words;
        total[ci] += words;
      }
    }
  }
  let best = -1;
  let bestScore = 0;
  for (let ci = 0; ci < CATS.length; ci++) {
    if (!longest[ci]) continue;
    const score = longest[ci] * 100 + total[ci];
    if (score > bestScore) { best = ci; bestScore = score; } // hòa điểm → danh mục đứng trước thắng (như cũ)
  }
  return best < 0 ? null : CATS[best];
}

export const KNOWN_CATEGORIES = Object.keys(CATEGORY_KEYWORDS);

/**
 * Chọn danh mục cho một sản phẩm nhập vào:
 *   1. Cột danh mục trong file (khớp tên danh mục web, hoặc quy đổi từ tên danh mục Shopee,
 *      hoặc giữ nguyên làm danh mục mới)
 *   2. Danh mục chủ trang chọn ở form (nếu không chọn "Tự nhận")
 *   3. Tự nhận theo tên sản phẩm → không nhận ra thì "Khác"
 */
export function resolveCategory({ raw = "", name = "", chosen = "" }) {
  const r = String(raw).trim();
  if (r && !/^\d+$/.test(r)) {
    const exact = KNOWN_CATEGORIES.find((c) => norm(c) === norm(r));
    if (exact) return { cat: exact, how: "file" };
    const mapped = classify(r);
    if (mapped) return { cat: mapped, how: "file" };
    return { cat: r.slice(0, 60), how: "file" };
  }
  if (chosen) return { cat: chosen, how: "chosen" };
  const auto = classify(name);
  return auto ? { cat: auto, how: "auto" } : { cat: FALLBACK_CATEGORY, how: "fallback" };
}
