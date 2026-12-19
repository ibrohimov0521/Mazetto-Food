import test from "node:test";
import assert from "node:assert/strict";
import { readCartSuggestionPrice, selectCartSuggestions } from "../lib/cart-suggestions.mjs";

const product = (id, code, extra = {}) => ({ id, name: id, category: { code }, sellingPrice: "6000", modifiers: [], variants: [], ...extra });
const ids = (xs) => xs.map((x) => x.id);
const xs = [
  product("burger", "BURGER"), product("fries", "FAST_FOOD"), product("sherbet", "CUSTOM"),
  product("kefir", "DRINKS"), product("cola", "DRINKS"), product("bbq", "SAUCES"),
  product("set", "SETS", { isCombo: true }), product("unknown-cohort", "OTHER"),
];
const suggest = (...ids) => selectCartSuggestions(xs, ids.map((productId) => ({ productId })));
test("only one available drink and sauce, preserving trusted catalog order", () => {
  assert.deepEqual(ids(suggest("burger")), ["kefir", "bbq"]);
  assert.deepEqual(ids(suggest("burger", "cola")), ["bbq"]);
  assert.deepEqual(ids(suggest("burger", "bbq")), ["kefir"]);
  assert.deepEqual(ids(suggest("burger", "cola", "bbq")), []);
});
test("no unsolicited suggestions with no known meal, bundle ambiguity, or unrecognized cart lines", () => {
  for (const cart of [[], ["sherbet"], ["kefir"], ["set"], ["burger", "set"], ["burger", "stale-id"]]) {
    assert.deepEqual(suggest(...cart), []);
  }
});
test("uses current default selling price; missing or invalid options never become offers", () => {
  const variants = [{ sellingPrice: "18000" }, { sellingPrice: "16500.50", isDefault: true }];
  assert.equal(readCartSuggestionPrice(product("x", "DRINKS", { variants })), "16500.50");
  for (const sellingPrice of ["", "-1", "NaN", "1e2", null]) {
    assert.equal(readCartSuggestionPrice(product("x", "DRINKS", { variants: [{ sellingPrice }] })), null);
  }
  assert.deepEqual(ids(selectCartSuggestions([
    xs[0], product("bad", "DRINKS", { sellingPrice: "" }), xs[4],
  ], [{ productId: "burger" }])), ["cola"]);
});
