import assert from "node:assert/strict";
import test from "node:test";
import { resolveCheckoutBranch } from "../lib/checkout-branch.mjs";

const sergeli = { id: "sergeli", name: "MAZETTO Sergeli" };
const others = { id: "another", name: "Other Branch" };

test("only one eligible branch is selected even with a stale preference", () => {
  assert.equal(resolveCheckoutBranch([sergeli], ""), sergeli);
  assert.equal(resolveCheckoutBranch([sergeli], others.id), sergeli);
});

test("multiple eligible branches preserve only a valid deliberate choice", () => {
  assert.equal(resolveCheckoutBranch([sergeli, others], sergeli.id), sergeli);
  assert.equal(resolveCheckoutBranch([sergeli, others], ""), undefined);
  assert.equal(resolveCheckoutBranch([sergeli, others], "old"), undefined);
  assert.equal(resolveCheckoutBranch([], sergeli.id), undefined);
});
