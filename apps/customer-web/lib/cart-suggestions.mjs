// Codes come from the customer catalogue. Names and translations are not category identifiers.
const mealCodes = new Set(["LAVASH", "CHICKEN_LAVASH", "BURGER", "CHICKEN_BURGER", "HOT_DOG", "DONER", "BLYUDALAR", "FAST_FOOD"]);
// FAST_FOOD is Mazetto's verified Gazaklar/Snacks catalogue category, not
// a text search for words like "fries". Bound the cost of each image grid.
const complementLimits = new Map([["DRINKS", 6], ["SAUCES", 3], ["FAST_FOOD", 3]]);
const isSet = (product, code) => product.isCombo || code === "SETS";

function preferDistinctFamilies(products, limit) {
  const families = new Set();
  const chosen = [];
  const more = [];
  for (const product of products) {
    const family = product.miniCategoryId ?? null;
    if (families.has(family)) {
      more.push(product);
    } else {
      families.add(family);
      chosen.push(product);
      if (chosen.length === limit) return chosen;
    }
  }
  return chosen.concat(more.slice(0, limit - chosen.length));
}

function selectComplements(products, items, codeOf, eligible, inScope = () => true) {
  if (!items.length) return [];
  const byId = new Map();
  for (const product of products) {
    if (inScope(product) && !byId.has(product.id)) byId.set(product.id, product);
  }
  const cartIds = new Set(items.map((item) => item.productId));
  const cartProducts = [...cartIds].map((id) => byId.get(id));
  // Stale/unrecognized lines cannot provide reliable context. A known set
  // does not poison a mixed cart, and we never use its unverified contents.
  if (cartProducts.some((product) => !product || !codeOf(product))
      || !cartProducts.some((product) => !isSet(product, codeOf(product)) && mealCodes.has(codeOf(product)))) return [];
  const cartCodes = new Set(cartProducts
    .filter((product) => !isSet(product, codeOf(product)))
    .map(codeOf));
  return [...complementLimits].flatMap(([code, limit]) => {
    if (cartCodes.has(code)) return [];
    const matches = [...byId.values()].filter((product) =>
      codeOf(product) === code && !isSet(product, code) && product.isAvailable !== false &&
      !cartIds.has(product.id) && eligible(product),
    );
    return preferDistinctFamilies(matches, limit);
  });
}

export function selectCartSuggestions(products, items, branchId = null) {
  // Before fulfillment is confirmed the public catalog also contains other branches' items.
  return selectComplements(products, items, (product) => product.category?.code?.toUpperCase(),
    (product) => readCartSuggestionPrice(product) !== null,
    (product) => product.branchId == null || product.branchId === branchId);
}

export function groupCartSuggestions(products) {
  const groups = new Map();
  for (const product of products) {
    const category = product.category;
    if (!category) continue;
    if (!groups.has(category.id)) groups.set(category.id, { category, products: [] });
    groups.get(category.id).products.push(product);
  }
  return [...groups.values()];
}

export function selectTelegramCartSuggestions(products, items, categories) {
  const codes = new Map(categories.map(({ id, code }) => [id, code?.toUpperCase()]));
  return selectComplements(products, items, (product) => codes.get(product.category.id),
    (product) => telegramSuggestionPrice(product) !== null);
}

export function telegramSuggestionPrice(product) {
  if (product.variants.length > 1 || product.modifiers.length > 0) return null;
  const variant = product.variants[0];
  if (variant?.isAvailable === false) return null;
  const value = variant ? variant.price : product.price;
  return Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.round(value * 100)) ? value : null;
}

export function readCartSuggestionPrice(product) {
  const variant = product.variants.find((option) => option.isDefault) ?? product.variants[0];
  if (variant?.isAvailable === false) return null;
  const price = variant ? variant.sellingPrice : product.sellingPrice;
  // Match the real selected default. No substitution with the base price on an invalid variant price.
  return typeof price === "string" && /^\d+(?:\.\d{1,2})?$/.test(price) && Number(price) > 0 && Number.isSafeInteger(Math.round(Number(price) * 100))
    ? price : null;
}
