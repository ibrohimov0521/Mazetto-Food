import test from "node:test";
import assert from "node:assert/strict";
import { verifiedQuoteSetOffer } from "../lib/cart-review.mjs";
const offer = { productId:"set",name:"Set",subtotal:"226000.10",savings:"12999.90" };
test("set savings must match the subtotal in the same quote, to the cent", () => {
  assert.equal(verifiedQuoteSetOffer("239000",offer),offer);
  for (const subtotal of ["234000","239000.01","239000.001","239e3","",null]) {
    assert.equal(verifiedQuoteSetOffer(subtotal,offer),null);
  }
});
test("the set offer requires an identified cheaper bundle and integer-safe currency", () => {
  for (const edit of [{subtotal:"0"},{savings:"0"},{savings:"-20"},{productId:" "},{name:""},{subtotal:"9999999999999999999"}]) {
    assert.equal(verifiedQuoteSetOffer("239000",{...offer,...edit}),null);
  }
});
