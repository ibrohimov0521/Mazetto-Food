import { test } from "node:test";
import assert from "node:assert/strict";
import { kitchenWorkTotals } from "../components/kitchen/kitchen-work-totals.mjs";

const item = (id, quantity, overrides = {}) => ({
  id, quantity, productName: "Lavash", stationRouting: "KITCHEN", ...overrides,
});
const ticket = (id, status, items, overrides = {}) => ({
  id, status, items,
  order: { id, branchId: "b1", branch: { name: "Sergeli" }, items: [] },
  ...overrides,
});

test("adds only NEW, ACCEPTED and COOKING quantities in the authorized queue", () => {
  const active = [
    ticket("t1", "NEW", [item("i1", "2")]),
    ticket("t2", "ACCEPTED", [item("i2", "3")]),
    ticket("t3", "COOKING", [item("i3", "1", { status: "CANCELLED" })]),
  ];
  for (const status of ["READY", "COMPLETED", "CANCELLED"]) {
    active.push(ticket(status, status, [item(status, "10")]));
  }
  active.push(ticket("served", "COOKING", [item("served", "10")], {
    order: { id: "served", items: [], status: "SERVED" },
  }));
  assert.deepEqual(kitchenWorkTotals(active).map((row) => [row.product, row.thousandths]), [["Lavash", 5000]]);
});

test("combines equivalent modifier order and exact decimals but separates variants, notes and station", () => {
  const cheese = { id: "cheese", name: "Pishloq", quantity: "1.000" };
  const garlic = { id: "garlic", name: "Sarimsoq", quantity: "2" };
  const orig = { variantName: "Katta", modifierSnapshot: [cheese, garlic] };
  const rows = kitchenWorkTotals([
    ticket("t", "NEW", [
      item("i1", "0.125", orig),
      item("i2", "0.300", { ...orig, modifierSnapshot: [garlic, { ...cheese, quantity: 1 }] }),
      item("i3", "0.250", { ...orig, variantName: "Kichik" }),
      item("i4", "1", { ...orig, notes: "Piyozsiz" }),
      item("i5", "1", { ...orig, stationRouting: "BAR" }),
      item("i6", "1", { ...orig, modifierSnapshot: [cheese] }),
      item("i7", "1", { ...orig, modifierSnapshot: [cheese, { ...garlic, quantity: "1" }] }),
    ]),
  ]);
  assert.equal(rows.length, 6);
  assert.equal(rows.find((row) => row.thousandths === 425)?.modifiers, "Pishloq, Sarimsoq ×2");
  assert.equal(rows.find((row) => row.note)?.note, "Piyozsiz");
  assert.equal(rows.find((row) => row.station === "BAR")?.thousandths, 1000);
});

test("does not mix same-named products or branches, or double count an older ticket revision", () => {
  const order = { id: "shared", branchId: "b1", items: [
    { id: "same", productId: "prod1", variantId: "large" },
    { id: "different", productId: "prod2", variantId: "large" },
  ] };
  const rows = kitchenWorkTotals([
    ticket("old", "COOKING", [item("o", "3", { orderItemId: "same" })], { order, revisionNumber: 1 }),
    ticket("new", "READY", [item("n", "3", { orderItemId: "same" })], { order, revisionNumber: 2 }),
    ticket("another", "COOKING", [
      item("different", "2", { orderItemId: "different" }),
      item("third", "5", { orderItemId: "third" }),
    ], { order, revisionNumber: 3 }),
    ticket("separate", "NEW", [item("b2", "4", { orderItemId: "different" })], { order: { ...order, id: "other", branchId: "b2" } }),
  ]);
  assert.deepEqual(rows.map((row) => row.thousandths), [5000, 4000, 2000]);
  assert.equal(kitchenWorkTotals([]).length, 0);
});
