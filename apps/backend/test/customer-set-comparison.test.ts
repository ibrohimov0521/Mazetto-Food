import test from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import { comparableSetCandidate, exactSetComparison } from "../src/modules/customers/customer-set-comparison";

const d = (n: string | number) => new Prisma.Decimal(n);
const line = (productId: string, quantity = 1, comparable = true) => ({ productId, quantity, comparable });
const component = (componentProductId: string | null, quantity = 1, unitLabel: string | null = "dona") =>
  ({ componentProductId, quantity: d(quantity), unitLabel });
const base = { id: "set", name: "Lavash va ichimlik", price: d("32000.25"),
  bundleItems: [component("lavash", 2), component("drink")] };

test("verified subtotal difference is exact, for the whole cart, including split lines", () => {
  assert.deepEqual(exactSetComparison([line("lavash"), line("lavash"), line("drink")], d("40000.80"), [base]), {
    productId: "set", name: base.name, subtotal: "32000.25", savings: "8000.55",
  });
});
test("never suggests partial, ambiguous, non-cheaper, weighted, or unresolved components", () => {
  const cart = [line("lavash", 2), line("drink")];
  for (const lines of [[...cart, line("sauce")], [line("lavash", 2, false), line("drink")], [line("lavash", 1.5), line("drink")]])
    assert.equal(exactSetComparison(lines, d(40000), [base]), null);
  for (const set of [
    { ...base, price: d(40000) },
    { ...base, price: d(0) },
    { ...base, bundleItems: [component(null, 2), component("drink")] },
    { ...base, bundleItems: [component("lavash", 2, "kg"), component("drink")] },
    { ...base, bundleItems: [component("lavash", 2, null), component("drink")] },
    { ...base, bundleItems: [component("lavash", 1), component("drink")] },
  ]) assert.equal(exactSetComparison(cart, d(40000), [set]), null);
});

test("exact choice distinguishes Pepsi sizes and never downgrades a retired choice", () => {
  const lavash = line("lavash", 2);
  const pepsi = (variantId: string) => ({ ...line("drink"), variantId, legacyComparable: false });
  const small = { ...component("drink"), componentVariantId: "025" };
  const explicit = { ...base, bundleItems: [component("lavash", 2), small] };
  assert.ok(exactSetComparison([lavash, pepsi("025")], d(40000), [explicit]));
  assert.equal(exactSetComparison([lavash, pepsi("050")], d(40000), [explicit]), null);
  assert.equal(exactSetComparison([lavash, line("drink")], d(40000), [explicit]), null);
  assert.equal(exactSetComparison([lavash, pepsi("025")], d(40000), [base]), null);
});

test("existing one-default-component links keep their previous behavior", () => {
  const cart = [line("lavash", 2), { ...line("drink"), variantId: "default", legacyComparable: true }];
  assert.ok(exactSetComparison(cart, d(40000), [base]));
});

test("set candidate price is the sole active default, not an alternate or retired variant", () => {
  const { id, name, bundleItems } = base;
  const product = { id, name, bundleItems, sellingPrice: d(32000), variants: [] };
  const option = { sellingPrice: d(31000), isDefault: true, isAvailable: true };
  assert.equal(comparableSetCandidate(product)[0]?.price.toString(), "32000");
  assert.equal(comparableSetCandidate({ ...product, variants: [option] })[0]?.price.toString(), "31000");
  assert.deepEqual(comparableSetCandidate({ ...product, variants: [option, option] }), []);
  assert.deepEqual(comparableSetCandidate({ ...product, variants: [{ ...option, isAvailable: false }] }), []);
  assert.deepEqual(comparableSetCandidate({ ...product, variants: [{ ...option, isDefault: false }] }), []);
});
