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
