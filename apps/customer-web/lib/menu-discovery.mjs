export { normalizeMenuSearch, menuSearchIndex, matchesMenuSearch } from "@mazetto/ui/catalog-search";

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
