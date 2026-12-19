import assert from "node:assert/strict";
import test from "node:test";
import { pickPreviousProducts } from "../lib/home-repeat-picks.ts";

test("home picks preserve own account order, de-duplicate, drop unavailable products and take current catalogue values", () => {
  const ids = ["retired", "favorite", "favorite", "item2", "item1", "item3", "item4"];
  const current = [
    { id: "item1", sellingPrice: "18000" },
    { id: "favorite", sellingPrice: "17000", name: "Current favourite" },
    { id: "item2", sellingPrice: "22000" },
    { id: "item3", sellingPrice: "24000" },
    { id: "item4", sellingPrice: "28000" },
  ];
  const rows = pickPreviousProducts(ids, current);
  assert.deepEqual(rows.map(({ id }) => id), ["favorite", "item2", "item1", "item3"]);
  assert.equal(rows[0], current[1]);
});
