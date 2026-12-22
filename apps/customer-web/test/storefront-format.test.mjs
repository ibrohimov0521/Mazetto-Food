import assert from "node:assert/strict";
import test from "node:test";
import { formatStorefrontMoney, formatStorefrontProductCount, formatStorefrontTimestamp, formatStorefrontShortTimestamp } from "../lib/storefront-format.mjs";

test("the same price retains decimal precision and uses the website's UZ/RU unit", () => {
  assert.equal(formatStorefrontMoney("1234.5", "uz"), "1\u00a0234,5\u00a0so‘m");
  assert.equal(formatStorefrontMoney("1234.5", "ru"), "1\u00a0234,5\u00a0сум");
  assert.equal(formatStorefrontMoney(0, "ru"), "0\u00a0сум");
  assert.equal(formatStorefrontMoney("not-a-price", "uz"), "—");
});
test("Russian catalog quantities agree with 1, 2 and 5 and the teen exceptions", () => {
  assert.deepEqual([1, 2, 5, 11, 22].map(n => formatStorefrontProductCount(n, "ru")), ["1 товар", "2 товара", "5 товаров", "11 товаров", "22 товара"]);
  assert.deepEqual([1, 2, 5].map(n => formatStorefrontProductCount(n, "uz")), ["1 ta mahsulot", "2 ta mahsulot", "5 ta mahsulot"]);
});
test("order timestamps cross into the new year at Tashkent midnight, not device midnight", () => {
  assert.match(formatStorefrontTimestamp("2026-12-31T19:02:00Z", "uz"), /^1-yan/);
  assert.match(formatStorefrontTimestamp("2026-12-31T19:02:00Z", "ru"), /^1 янв/);
  for (const locale of ["uz", "ru"]) {
    assert.match(formatStorefrontTimestamp("2026-12-31T18:59:00Z", locale), /2026.*23:59/);
    assert.match(formatStorefrontTimestamp("2026-12-31T19:02:00Z", locale), /2027.*00:02/);
    assert.equal(formatStorefrontTimestamp("invalid", locale), "—");
  }
});

test("compact order-card date crosses Tashkent midnight without device timezone", () => {
  assert.equal(formatStorefrontShortTimestamp("2026-12-31T18:59:00Z"), "31.12.26 23:59");
  assert.equal(formatStorefrontShortTimestamp("2026-12-31T19:02:00Z"), "01.01.27 00:02");
  assert.equal(formatStorefrontShortTimestamp("invalid"), "—");
});
