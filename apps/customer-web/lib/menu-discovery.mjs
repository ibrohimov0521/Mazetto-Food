const cyrillic = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo",
  ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
  ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
  ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
  ў: "o", қ: "q", ғ: "g", ҳ: "h",
};

/** @param {string} value */
export function normalizeMenuSearch(value) {
  return value
    .toLowerCase()
    .replace(/[а-яёўқғҳ]/g, (letter) => cyrillic[/** @type {keyof typeof cyrillic} */ (letter)])
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/['`’‘ʻʼ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\b(?:cheese ?burger|chiz ?burger)\b/g, "chizburger")
    .trim();
}

/**
 * @param {{ name: string; description?: string | null; code?: string }} product
 * @returns {string}
 */
export function menuSearchIndex(product) {
  return normalizeMenuSearch([product.name, product.description, product.code].filter(Boolean).join(" "));
}

/** @param {string} index @param {string} normalizedQuery */
export function matchesMenuSearch(index, normalizedQuery) {
  return !normalizedQuery || normalizedQuery.split(" ").every((term) => index.includes(term));
}

const safeId = /^[\w-]{1,100}$/u;

/** @param {URLSearchParams} params */
export function readMenuLocation(params) {
  const id = (/** @type {string} */ key) => {
    const value = params.get(key) ?? "";
    return safeId.test(value) ? value : "";
  };
  return {
    categoryId: id("category"),
    productId: id("product"),
    miniCategoryId: id("mini"),
    query: (params.get("q") ?? "").trim().slice(0, 100),
  };
}

/** @param {{ categoryId: string; productId: string; miniCategoryId?: string; query: string }} location */
export function menuLocationParams(location) {
  const params = new URLSearchParams();
  if (safeId.test(location.categoryId)) params.set("category", location.categoryId);
  if (safeId.test(location.productId)) params.set("product", location.productId);
  if (location.miniCategoryId && safeId.test(location.miniCategoryId)) params.set("mini", location.miniCategoryId);
  if (location.query.trim()) params.set("q", location.query.trim().slice(0, 100));
  return params;
}
