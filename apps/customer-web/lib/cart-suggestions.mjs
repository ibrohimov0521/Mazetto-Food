// Codes come from the customer catalogue. Names and translations are not category identifiers.
const mealCodes = new Set(["LAVASH", "CHICKEN_LAVASH", "BURGER", "CHICKEN_BURGER", "HOT_DOG", "DONER", "BLYUDALAR", "FAST_FOOD"]);
const complementCodes = ["DRINKS", "SAUCES"];

function selectComplements(products, items, codeOf, eligible) {
  if (!items.length) return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  const cartIds = new Set(items.map((item) => item.productId));
  const cartProducts = [...cartIds].map((id) => byId.get(id));
  // Incomplete catalog coverage and sets with unknown contents are not reliable pairings.
  if (cartProducts.some((product) => !product || !codeOf(product) || product.isCombo || codeOf(product) === "SETS")
      || !cartProducts.some((product) => mealCodes.has(codeOf(product)))) return [];
  const cartCodes = new Set(cartProducts.map(codeOf));
  return complementCodes.flatMap((code) => {
    if (cartCodes.has(code)) return [];
    const matches = products.filter((product) =>
      codeOf(product) === code && !product.isCombo && product.isAvailable !== false &&
      !cartIds.has(product.id) && eligible(product),
    );
    const first = matches[0];
    if (!first) return [];
    // Offer a second family before a second size of the same drink.
    const other = matches.find((product) => product.id !== first.id &&
      product.miniCategoryId && product.miniCategoryId !== first.miniCategoryId)
      ?? matches.find((product) => product.id !== first.id);
    return other ? [first, other] : [first];
  });
}

export function selectCartSuggestions(products, items, branchId = null) {
  // Before fulfillment is confirmed the public catalog also contains other branches' items.
  return selectComplements(products, items, (product) => product.category?.code?.toUpperCase(),
    (product) => (product.branchId == null || product.branchId === branchId) &&
      readCartSuggestionPrice(product) !== null);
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
