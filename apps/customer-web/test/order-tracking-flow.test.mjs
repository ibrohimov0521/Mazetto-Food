import assert from "node:assert/strict";
import test from "node:test";
import { trackingLabel, trackingStatus, trackingSteps } from "../lib/order-tracking.ts";

test("delivery keeps Tayyor until the courier starts, then completes as Yetkazildi", () => {
  const delivery = { type: "DELIVERY", status: "READY", order: { status: "READY" } };
  assert.deepEqual(trackingSteps("DELIVERY"), ["NEW", "PREPARING", "READY", "SERVED", "COMPLETED"]);
  assert.equal(trackingLabel(trackingStatus(delivery), delivery.type), "Tayyor");
  delivery.order.status = "SERVED";
  assert.equal(trackingLabel(trackingStatus(delivery), delivery.type), "Kuryer yo\u2018lda");
  delivery.order.status = "COMPLETED";
  assert.equal(trackingLabel(trackingStatus(delivery), delivery.type), "Yetkazildi");
});

test("pickup and hall orders use one prep step and one handoff step", () => {
  for (const type of ["PICKUP", "TAKEAWAY", "DINE_IN"]) {
    assert.deepEqual(trackingSteps(type), ["NEW", "PREPARING", "READY", "COMPLETED"]);
    assert.equal(trackingLabel("CONFIRMED", type), "Yangi buyurtma");
    assert.equal(trackingLabel("ACCEPTED", type), "Tayyorlanmoqda");
    assert.equal(trackingLabel("COOKING", type), "Tayyorlanmoqda");
    assert.equal(trackingLabel("SERVED", type), "Topshirildi");
    assert.equal(trackingLabel("COMPLETED", type), "Topshirildi");
    assert.equal(trackingLabel("CANCELLED", type), "Bekor qilindi");
  }
  assert.equal(trackingLabel("SERVED", "DELIVERY", "ru"), "Курьер в пути");
});
