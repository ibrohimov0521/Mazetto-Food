// Codes come from the customer catalogue. Names and translations are not category identifiers.
const mealCodes = new Set(["LAVASH", "BURGER", "HOT_DOG", "DONER", "BLYUDALAR", "FAST_FOOD"]);
const complementCodes = ["DRINKS", "SAUCES"];

function codeOf(product) {
  return product?.category?.code?.toUpperCase();
}

export function selectCartSuggestions(products, items) {
  if (!items.length) return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  const cartIds = new Set(items.map((item) => item.productId));
  const cartProducts = [...cartIds].map((id) => byId.get(id));
  // Incomplete catalog coverage and sets with unknown contents are not reliable pairings.
  if (cartProducts.some((product) => !product || product.isCombo || codeOf(product) === "SETS")
      || !cartProducts.some((product) => mealCodes.has(codeOf(product)))) return [];
  const cartCodes = new Set(cartProducts.map(codeOf));
  return complementCodes.flatMap((code) => {
    if (cartCodes.has(code)) return [];
    const product = products.find((candidate) =>
      codeOf(candidate) === code && !candidate.isCombo && !cartIds.has(candidate.id)
      && readCartSuggestionPrice(candidate) !== null,
    );
    return product ? [product] : [];
  });
}

export function readCartSuggestionPrice(product) {
  const variant = product.variants.find((option) => option.isDefault) ?? product.variants[0];
  const price = variant ? variant.sellingPrice : product.sellingPrice;
  // Match the real selected default. No substitution with the base price on an invalid variant price.
  return typeof price === "string" && /^\d+(?:\.\d{1,2})?$/.test(price) && Number.isSafeInteger(Math.round(Number(price) * 100))
    ? price : null;
}
