import assert from "node:assert/strict";
import test from "node:test";
import { staffErrorMessage } from "../lib/staff-error-message.mjs";

test("formats offline, timeout, credentials and malformed server responses in Uzbek", () => {
  assert.match(staffErrorMessage(new TypeError("Failed to fetch"), { login: true }), /aloqa o‘rnatilmadi/);
  assert.match(staffErrorMessage(new TypeError("Load failed")), /aloqa o‘rnatilmadi/);
  assert.match(staffErrorMessage(new DOMException("aborted", "TimeoutError")), /javobi kechikdi/);
  assert.match(staffErrorMessage("Invalid credentials", { status: 401, login: true }), /parol noto‘g‘ri/);
  assert.match(staffErrorMessage(["identifier must be a string"], { status: 400, login: true }), /parolni tekshiring/);
  assert.match(staffErrorMessage("Forbidden", { status: 403 }), /ruxsatingiz yo‘q/);
  assert.match(staffErrorMessage("Service Unavailable", { status: 503 }), /vaqtinchalik muammo/);
});

test("preserves an Uzbek business message and translates known English messages", () => {
  const business = "Bu amal uchun avval smenani ochish kerak.";
  assert.equal(staffErrorMessage(business, { status: 409 }), business);
  assert.match(staffErrorMessage("Order creation is still in progress", { status: 409 }), /bajarilmoqda/);
  assert.match(staffErrorMessage("Product not found", { status: 404 }), /topilmadi/);
});
