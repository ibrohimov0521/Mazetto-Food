import assert from "node:assert/strict";
import test from "node:test";
import { isValidPosDeliveryFee, isValidPosDeliveryPhone } from "../lib/pos-delivery-validation.mjs";
test("manual fee accepts free delivery and the agreed maximum but not a phone number", () => {
  for (const fee of ["0", "10000", "100000"]) assert.equal(isValidPosDeliveryFee(fee), true);
  for (const fee of ["", "-1", "100001", "900000000", "1.5", "abc", "1e4"]) assert.equal(isValidPosDeliveryFee(fee), false);
});
test("phone accepts server-supported national and international formats", () => {
  for (const phone of ["901234567", "+998 90 123 45 67", "998901234567", "00998901234567"]) assert.equal(isValidPosDeliveryPhone(phone), true);
  for (const phone of ["", "12345678", "9012345678", "+79012345678", "+901234567", "9989012345678"]) assert.equal(isValidPosDeliveryPhone(phone), false);
});
