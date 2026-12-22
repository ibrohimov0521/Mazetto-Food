// Use existing catalog facts only. A description remains complete on the detail page.
const defaultNames = /^(?:стандарт(?:ный)?|стандартный вариант|standart|standard|asosiy|default)$/iu;

/** @param {string} name @param {string | null | undefined} description @param {{name: string}[]} variants */
export function conciseProductDetail(name, description, variants = []) {
  const normalized = (description ?? "").trim().replace(/\s+/gu, " ");
  let detail = normalized;
  if (normalized.toLocaleLowerCase().startsWith(name.toLocaleLowerCase())) {
    const rest = normalized.slice(name.length);
    if (!rest || /^[\s:.,–—-]/u.test(rest)) {
      detail = rest.replace(/^[\s:.,–—-]+/u, "");
    }
  }
  if (!detail) return variants.length === 1 && !defaultNames.test(variants[0].name.trim()) ? variants[0].name.trim() : "";
  if (detail.length <= 44) return detail;
  // Prefer an actual first clause instead of showing a cut fragment of the next one.
  const clause = /^.{12,42}?[.;!?](?=\s|$)/u.exec(detail)?.[0];
  if (clause) return clause;
  const prefix = detail.slice(0, 43);
  const boundary = prefix.lastIndexOf(" ");
  // Keep a single long name intact; card CSS wraps only if space actually runs out.
  const complete = boundary > 0 ? prefix.slice(0, boundary) : /^\S+/u.exec(detail)?.[0] ?? "";
  return complete.trimEnd().replace(/[.,;:–—-]+$/u, "") + "…";
}

/**
 * Optional compact preview only: do not present untranslated Latin/Uzbek copy
 * as Russian. The full source description remains available in product detail.
 * @param {string} name @param {string | null | undefined} description
 * @param {{name: string}[]} variants @param {string} locale
 */
export function conciseLocalizedProductDetail(name, description, variants = [], locale = "uz") {
  const preview = conciseProductDetail(name, description, variants);
  return locale === "ru" && preview && !/\p{Script=Cyrillic}/u.test(preview) ? "" : preview;
}

/**
 * Split only a volume explicitly named at the end of a drink's catalog title.
 * Keep every original character, including its separator and number format.
 * @param {string} name
 * @param {string | null | undefined} categoryCode
 */
export function splitDrinkTitleVolume(name, categoryCode) {
  if (categoryCode !== "DRINKS") return null;
  const match = /^(.*\S)(\s+)((?:\d{1,4}(?:[.,]\d{1,3})?)\s*(?:ml|мл|litr|литр|l|л))$/iu.exec(name);
  return match ? { name: match[1], separator: match[2], volume: match[3] } : null;
}

/** @template {{id: string, categoryId: string, miniCategoryId?: string | null, isRecommended?: boolean}} T @param {{id: string, categoryId: string, miniCategoryId?: string | null}} product @param {T[]} items */
export function relatedProductChoices(product, items) {
  const seen = new Set([product.id]);
  return items.filter((item) => {
    if (item.categoryId !== product.categoryId || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  }).sort((a, b) => {
    const rank = (item) => (product.miniCategoryId && item.miniCategoryId === product.miniCategoryId ? 2 : 0) + (item.isRecommended ? 1 : 0);
    return rank(b) - rank(a);
  }).slice(0, 4);
}
