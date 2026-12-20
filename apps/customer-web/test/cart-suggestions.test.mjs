import test from "node:test";
import assert from "node:assert/strict";
import { readCartSuggestionPrice, selectCartSuggestions, selectTelegramCartSuggestions, telegramSuggestionPrice } from "../lib/cart-suggestions.mjs";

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

test("Telegram suggestions use existing category IDs and never add an ambiguous item", () => {
  const mk = (id, group, extra={}) => ({ id, category: {id:group}, price:6000, variants:[], modifiers:[], ...extra });
  const groups = [{id:"meal",code:"CHICKEN_LAVASH"}, {id:"bev",code:"DRINKS"}, {id:"dip",code:"SAUCES"}];
  const catalog = [mk("l","meal"), mk("combo","meal",{isCombo:true}),
    mk("choose","bev",{variants:[{price:5000},{price:7000}]}),
    mk("cola","bev",{variants:[{price:6500}]}), mk("dip","dip")];
  const suggest = (...cart) => ids(selectTelegramCartSuggestions(catalog, cart.map(productId=>({productId})), groups));
  assert.deepEqual(suggest("l"), ["cola","dip"]);
  assert.deepEqual(suggest("l","cola"), ["dip"]);
  assert.deepEqual(suggest("l","combo"), []);
  assert.deepEqual(suggest("l",undefined), []);
  assert.deepEqual(suggest("l","stale"), []);
  assert.equal(telegramSuggestionPrice(catalog[3]),6500);
  assert.equal(telegramSuggestionPrice(catalog[2]),null);
  assert.equal(telegramSuggestionPrice(mk("p","dip",{modifiers:[{}]})),null);
});
