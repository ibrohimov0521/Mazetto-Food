import assert from "node:assert/strict";
import test from "node:test";
import { isOperationalPaymentMethod } from "../src/modules/payments/payments.service";

test("cashier can record verified Click, Pay me and Tanishlarga, not history-only methods", () => {
  assert.equal(isOperationalPaymentMethod("CASH"), true);
  assert.equal(isOperationalPaymentMethod("cash"), true);
  assert.equal(isOperationalPaymentMethod("CARD"), true);
  assert.equal(isOperationalPaymentMethod("UZCARD"), false);
  assert.equal(isOperationalPaymentMethod("HUMO"), false);
  assert.equal(isOperationalPaymentMethod("CLICK"), true);
  assert.equal(isOperationalPaymentMethod("PAYME"), true);
  assert.equal(isOperationalPaymentMethod("FAMILIAR"), true);
  assert.equal(isOperationalPaymentMethod("ONLINE"), false);
  assert.equal(isOperationalPaymentMethod("UNKNOWN"), false);
});
