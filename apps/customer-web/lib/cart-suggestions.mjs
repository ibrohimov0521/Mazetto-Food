// Codes come from the customer catalogue. Names and translations are not category identifiers.
const mealCodes = new Set(["LAVASH", "CHICKEN_LAVASH", "BURGER", "CHICKEN_BURGER", "HOT_DOG", "DONER", "BLYUDALAR", "FAST_FOOD"]);
const complementCodes = ["DRINKS", "SAUCES"];

function selectComplements(products, items, codeOf, eligible, isCombo) {
  if (!items.length) return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  const cartIds = new Set(items.map((item) => item.productId));
  const cartProducts = [...cartIds].map((id) => byId.get(id));
  // Incomplete catalog coverage and sets with unknown contents are not reliable pairings.
  if (cartProducts.some((product) => !product || !codeOf(product) || isCombo(product) || codeOf(product) === "SETS")
      || !cartProducts.some((product) => mealCodes.has(codeOf(product)))) return [];
  const cartCodes = new Set(cartProducts.map(codeOf));
  return complementCodes.flatMap((code) => {
    if (cartCodes.has(code)) return [];
    const product = products.find((candidate) =>
      codeOf(candidate) === code && !isCombo(candidate) && !cartIds.has(candidate.id) && eligible(candidate),
    );
    return product ? [product] : [];
  });
}

export function selectCartSuggestions(products, items) {
  return selectComplements(products, items, (product) => product.category?.code?.toUpperCase(),
    (product) => readCartSuggestionPrice(product) !== null, (product) => Boolean(product.isCombo));
}

export function selectTelegramCartSuggestions(products, items, categories) {
  const codes = new Map(categories.map(({ id, code }) => [id, code?.toUpperCase()]));
  return selectComplements(products, items, (product) => codes.get(product.category.id),
    (product) => telegramSuggestionPrice(product) !== null, (product) => Boolean(product.isCombo));
}

export function telegramSuggestionPrice(product) {
  if (product.variants.length > 1 || product.modifiers.length > 0) return null;
  const value = product.variants[0]?.price ?? product.price;
  return Number.isFinite(value) && value > 0 && Number.isSafeInteger(Math.round(value * 100)) ? value : null;
}

export function readCartSuggestionPrice(product) {
  const variant = product.variants.find((option) => option.isDefault) ?? product.variants[0];
  const price = variant ? variant.sellingPrice : product.sellingPrice;
  // Match the real selected default. No substitution with the base price on an invalid variant price.
  return typeof price === "string" && /^\d+(?:\.\d{1,2})?$/.test(price) && Number.isSafeInteger(Math.round(Number(price) * 100))
    ? price : null;
}
