import assert from "node:assert/strict";
import test from "node:test";
import { isFinishedOrder, lastStatusUpdate, orderTimeline, trackingLabel, trackingStatus, trackingSteps } from "../lib/order-tracking.ts";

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

test("status timeline keeps actual events, one current point and un-timestamped planned states", () => {
  const pickup = { type: "PICKUP", status: "READY" };
  const history = [
    { id: "prep", toStatus: "COOKING", createdAt: "2026-12-22T09:02:00Z" },
    { id: "new", toStatus: "NEW", createdAt: "2026-12-22T09:00:00Z" },
    { id: "legacy", toStatus: "CONFIRMED", createdAt: "2026-12-22T09:01:00Z" },
    { id: "ready", toStatus: "READY", createdAt: "2026-12-22T09:03:00Z" },
    { id: "invalid", toStatus: "CANCELLED", createdAt: "invalid-date" },
  ];
  assert.deepEqual(orderTimeline(pickup, history).map(({ status, state, event }) => [status, state, event?.id]), [
    ["NEW", "recorded", "new"],
    ["PREPARING", "recorded", "prep"],
    ["READY", "current", "ready"],
    ["COMPLETED", "upcoming", undefined],
  ]);
  assert.equal(lastStatusUpdate(pickup, history), "2026-12-22T09:03:00Z");
  assert.equal(lastStatusUpdate({ ...pickup, status: "COMPLETED" }, history), null);
  assert.equal(lastStatusUpdate(pickup, []), null);
});

test("terminal only means completed or cancelled after pickup normalization", () => {
  assert.equal(isFinishedOrder({ type: "DELIVERY", status: "SERVED" }), false);
  assert.equal(isFinishedOrder({ type: "PICKUP", status: "SERVED" }), true);
  assert.equal(isFinishedOrder({ type: "PICKUP", status: "CANCELLED" }), true);
  assert.deepEqual(orderTimeline({ type: "DELIVERY", status: "CANCELLED" }, []).map(({ status, state }) => [status, state]), [["CANCELLED", "current"]]);
});
