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
  if (!normalizedQuery) return true;
  const terms = normalizedQuery.split(" ");
  // A numbered name/code is matched as adjacent terms; do not accidentally
  // select another item because the number occurs in its unrelated ID.
  // Standalone numbers still match partial identifiers.
  if (terms.length > 1 && terms.some(term => /^\d+$/.test(term))) {
    const tokens = index.split(" ");
    return tokens.some((_, start) => terms.every((term, offset) => {
      const token = tokens[start + offset] ?? "";
      return /^\d+$/.test(term) ? token === term : token.includes(term);
    }));
  }
  return terms.every(term => index.includes(term));
}
