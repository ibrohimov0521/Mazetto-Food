import assert from "node:assert/strict";
import test from "node:test";
import { cartReviewPricing, customerOrderItemsPayload } from "../lib/cart-review.mjs";

test("only a known quote can replace the cart subtotal with a total", () => {
  assert.deepEqual(cartReviewPricing(29000, null), {
    subtotal: 29000, deliveryFee: null, total: 29000, quoted: false,
  });
  assert.deepEqual(cartReviewPricing(29000, { subtotal: "30000.00", deliveryFee: "7000.00", total: "37000.00" }), {
    subtotal: 30000, deliveryFee: 7000, total: 37000, quoted: true,
  });
  assert.deepEqual(cartReviewPricing(29000, { subtotal: "29000.00", deliveryFee: "0.00", total: "29000.00" }), {
    subtotal: 29000, deliveryFee: 0, total: 29000, quoted: true,
  });
  assert.equal(cartReviewPricing(29000, { subtotal: "29000.00", deliveryFee: "", total: "29000.00" }).quoted, false);
});

test("the cart quote only sends authoritative item identifiers, not prices", () => {
  const items = [
    { productId: "a", variantId: "b", quantity: 2, notes: "demo", price: 29000, modifiers: [
      { modifierId: "c", quantity: 2, price: 3000 }, { modifierId: "d" },
    ] },
  ];
  assert.deepEqual(customerOrderItemsPayload(items), [
    { productId: "a", variantId: "b", quantity: 2, notes: "demo", modifiers: [
      { modifierId: "c", quantity: 2 }, { modifierId: "d", quantity: 1 },
    ] },
  ]);
});
