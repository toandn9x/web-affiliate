// Địa chỉ trang cho Google: chữ thường không dấu, nối bằng gạch ngang.
//   /danh-muc/lam-dep                         trang một danh mục
//   /san-pham/kinh-cuong-luc-iphone-21d.<id>  trang một sản phẩm (id sau dấu chấm cuối; tên đổi thì chuyển hướng 301)

export function slugify(s, max = 80) {
  const base = String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base.length <= max) return base;
  const cut = base.slice(0, max);
  const at = cut.lastIndexOf("-");
  return (at > max / 2 ? cut.slice(0, at) : cut).replace(/-+$/, "");
}

export function productPath(p) {
  return `/san-pham/${slugify(p.name) || "san-pham"}.${encodeURIComponent(p.id)}`;
}

/** Đường dẫn cho từng danh mục; hai danh mục ra cùng chữ không dấu thì thêm -2, -3… (thứ tự cố định theo danh sách). */
export function categoryPaths(cats) {
  const used = new Set();
  const out = {};
  for (const c of cats || []) {
    const s = slugify(c, 60) || "khac";
    let k = s;
    for (let n = 2; used.has(k); n++) k = `${s}-${n}`;
    used.add(k);
    out[c] = `/danh-muc/${k}`;
  }
  return out;
}
