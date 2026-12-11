import assert from "node:assert/strict";
import test from "node:test";
import { canSplitCashAndCard, splitCashAndCard } from "../lib/partial-cash-payment.mjs";

test("both active methods are needed to offer Qisman naqd", () => {
  assert.equal(canSplitCashAndCard(["CASH", "CARD"]), true);
  assert.equal(canSplitCashAndCard(["CASH"]), false);
  assert.equal(canSplitCashAndCard(["CASH", "CLICK"]), false);
});

test("40 000 cash on 100 000 leaves 60 000 for card, preserving exact decimal totals", () => {
  assert.deepEqual(splitCashAndCard(100000, "40000"), { cash: 40000, card: 60000 });
  assert.deepEqual(splitCashAndCard(100000.25, "40000"), { cash: 40000, card: 60000.25 });
});

test("missing, entire, excessive or malformed cash cannot be treated as split", () => {
  for (const value of ["", "0", "100000", "100001", "1.5", "-1", "1e2", " 5"]) {
    assert.equal(splitCashAndCard(100000, value), null);
  }
  assert.equal(splitCashAndCard(0, "1"), null);
  assert.equal(splitCashAndCard(Infinity, "1"), null);
});
