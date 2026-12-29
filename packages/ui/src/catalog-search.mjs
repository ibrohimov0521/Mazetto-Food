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
 * @param {{ name: string; description?: string | null; code?: string; id?: string }} product
 * @returns {string}
 */
export function menuSearchIndex(product) {
  return normalizeMenuSearch([product.name, product.description, product.code, product.id].filter(Boolean).join(" "));
}

/** @param {string} index @param {string} normalizedQuery */
export function matchesMenuSearch(index, normalizedQuery) {
  return !normalizedQuery || normalizedQuery.split(" ").every((term) => index.includes(term));
}

