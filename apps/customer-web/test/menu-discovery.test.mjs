import assert from "node:assert/strict";
import test from "node:test";
import {
  matchesMenuSearch,
  menuLocationParams,
  menuSearchIndex,
  normalizeMenuSearch,
  readMenuLocation,
} from "../lib/menu-discovery.mjs";

test("catalog aliases and Cyrillic work across localized product names", () => {
  const indexed = menuSearchIndex({ name: "Двойной чикен чизбургер", code: "BURGER-37" });
  for (const query of ["cheeseburger", "cheese burger", "чизбургер", "ЧИКЕН чизбургер", "burger 37"]) {
    assert.ok(matchesMenuSearch(indexed, normalizeMenuSearch(query)), query);
  }
  assert.ok(!matchesMenuSearch(indexed, normalizeMenuSearch("lavash")));
});

test("search ignores case, apostrophe styles, and punctuation", () => {
  const indexed = menuSearchIndex({ name: "Qo‘zi goʻshti", description: "Qovurilgan go'sht" });
  for (const query of ["qo'zi", "ГОШТИ", "qovurilgan, qo'zi", ""]) {
    assert.ok(matchesMenuSearch(indexed, normalizeMenuSearch(query)), query);
  }
});

test("menu return URLs preserve context and reject malformed IDs", () => {
  const location = { categoryId: "burger-1", productId: "product_2", miniCategoryId: "mini-1", query: "tovuq & pishloq" };
  assert.deepEqual(readMenuLocation(menuLocationParams(location)), location);
  assert.deepEqual(readMenuLocation(new URLSearchParams("category=%2F%2Foffsite.test&product=%3Cscript%3E")), {
    categoryId: "", productId: "", miniCategoryId: "", query: "",
  });
});
