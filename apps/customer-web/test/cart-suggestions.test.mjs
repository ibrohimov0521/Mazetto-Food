import test from "node:test";
import assert from "node:assert/strict";
import { groupCartSuggestions, readCartSuggestionPrice, selectCartSuggestions, selectTelegramCartSuggestions, telegramSuggestionPrice } from "../lib/cart-suggestions.mjs";

const product = (id, code, extra = {}) => ({ id, name: id, category: { id: code, code }, sellingPrice: "6000", modifiers: [], variants: [], ...extra });
const ids = (xs) => xs.map((x) => x.id);
const xs = [
  product("burger", "BURGER"), product("fries", "FAST_FOOD"), product("sherbet", "CUSTOM"),
  product("kefir", "DRINKS"), product("cola", "DRINKS"), product("bbq", "SAUCES"),
  product("set", "SETS", { isCombo: true }), product("unknown-cohort", "OTHER"),
];
const suggest = (...ids) => selectCartSuggestions(xs, ids.map((productId) => ({ productId })));
test("offer alternatives for each missing group and stop suggesting it after an add", () => {
  assert.deepEqual(ids(suggest("burger")), ["kefir", "cola", "bbq"]);
  assert.deepEqual(ids(suggest("burger", "cola")), ["bbq"]);
  assert.deepEqual(ids(suggest("burger", "bbq")), ["kefir", "cola"]);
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
  for (const sellingPrice of ["0", "0.00", "", "-1", "NaN", "1e2", null]) {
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

test("guests get global offers only; selected branch never leaks offers from another branch", () => {
  const catalog = [
    xs[0], product("north", "DRINKS", { branchId: "a" }),
    product("south", "DRINKS", { branchId: "b" }),
    product("water", "DRINKS", { branchId: null }), xs[5],
  ];
  const offers = (branchId) => ids(selectCartSuggestions(catalog, [{ productId: "burger" }], branchId));
  assert.deepEqual(offers(null), ["water", "bbq"]);
  assert.deepEqual(offers("a"), ["north", "water", "bbq"]);
  assert.deepEqual(offers("b"), ["south", "water", "bbq"]);
});

test("up to two per group, distinct families before sizes, no unavailable, duplicate, or combo offers", () => {
  const catalog = [
    xs[0], product("sold-out", "DRINKS", { isAvailable: false }),
    product("bad-size", "DRINKS", { variants: [{ isAvailable: false, sellingPrice: "1000" }] }),
    product("kit", "SAUCES", { isCombo: true }),
    product("small", "DRINKS", { miniCategoryId: "cola" }),
    product("large", "DRINKS", { miniCategoryId: "cola" }),
    product("juice", "DRINKS", { miniCategoryId: "juice" }),
    xs[5], xs[5], product("chili", "SAUCES"), product("garlic", "SAUCES"),
  ];
  const offers = selectCartSuggestions(catalog, [{ productId: "burger" }]);
  const groups = groupCartSuggestions(offers);
  assert.deepEqual(groups.map(({ category, products }) => [category.id, ...ids(products)]), [
    ["DRINKS", "small", "juice"], ["SAUCES", "bbq", "chili"],
  ]);
});

test("Telegram displays two per group and never silently falls back from a missing variant price", () => {
  const catalog = [...xs, product("chili", "SAUCES")].map((p) => ({ ...p, price: 5000 }));
  const categories = catalog.map(({ category }) => category);
  const badDrink = { ...catalog[3], id: "broken", variants: [{ price: null }] };
  const offered = selectTelegramCartSuggestions([badDrink, ...catalog], [{ productId: "burger" }], categories);
  assert.equal(telegramSuggestionPrice(badDrink), null);
  assert.deepEqual(ids(offered), ["kefir", "cola", "bbq", "chili"]);
});
