/**
 * Use only the current server quote; a subtotal is not a delivery total.
 * @param {number} subtotal
 * @param {{subtotal: string, deliveryFee: string, total: string} | null | undefined} quote
 */
export function cartReviewPricing(subtotal, quote) {
  if (quote) {
    const values = [quote.subtotal, quote.deliveryFee, quote.total];
    if (values.every((value) =>
      typeof value === "string" && value.trim() && Number.isFinite(Number(value)) &&
      Number(value) >= 0
    )) {
      return {
        subtotal: Number(quote.subtotal),
        deliveryFee: Number(quote.deliveryFee),
        total: Number(quote.total),
        quoted: true,
      };
    }
  }
  return { subtotal, deliveryFee: null, total: subtotal, quoted: false };
}

/** @param {unknown} value */
function toMinorUnits(value) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const [major, minor = ""] = value.split(".");
  const units = Number(major) * 100 + Number(minor.padEnd(2, "0"));
  return Number.isSafeInteger(units) ? units : null;
}

/**
 * Display an offer only when it matches the subtotal in that exact quote.
 * @param {unknown} subtotal
 * @param {{productId:string,name:string,subtotal:string,savings:string}|null|undefined} offer
 */
export function verifiedQuoteSetOffer(subtotal, offer) {
  if (!offer || typeof offer.productId !== "string" || !offer.productId.trim() ||
      typeof offer.name !== "string" || !offer.name.trim()) return null;
  const cart = toMinorUnits(subtotal);
  const set = toMinorUnits(offer.subtotal);
  const saving = toMinorUnits(offer.savings);
  return cart !== null && set !== null && saving !== null && set > 0 && saving > 0 && cart - set === saving
    ? offer : null;
}

/**
 * Same item shape as checkout/order placement; never send client-side prices.
 * @param {readonly import("./cart").CartItem[]} items
 */
export function customerOrderItemsPayload(items) {
  return items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    notes: item.notes,
    modifiers: item.modifiers.map((modifier) => ({
      modifierId: modifier.modifierId,
      quantity: modifier.quantity ?? 1,
    })),
  }));
}
