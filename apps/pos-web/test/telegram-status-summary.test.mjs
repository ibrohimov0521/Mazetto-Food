import assert from "node:assert/strict";
import test from "node:test";
import { telegramStatusSummary } from "../lib/telegram-status-summary.ts";

test("Telegram delivery progress and local handoff stay distinct", () => {
  const result = telegramStatusSummary([
    { type: "DELIVERY", status: "SERVED", count: 3 },
    { type: "DELIVERY", status: "COMPLETED", count: 2 },
    { type: "TAKEAWAY", status: "SERVED", count: 4 },
    { type: "TAKEAWAY", status: "COMPLETED", count: 1 },
    { type: "DINE_IN", status: "SERVED", count: 5 },
    { type: "DINE_IN", status: "COMPLETED", count: 7 },
  ]);
  const count = (status) => result.statuses.find((entry) => entry.status === status).count;
  assert.equal(count("EN_ROUTE"), 3);
  assert.equal(count("DELIVERED"), 2);
  assert.equal(count("HANDED_OVER"), 5);
  assert.equal(count("SERVED"), 5);
  assert.equal(result.recentCompletedOrders, 14);
  assert.equal(result.totalStatusCount, 22);
});

test("legacy API data without an order type does not falsely claim delivery", () => {
  const result = telegramStatusSummary([{ status: "SERVED", count: 3 }]);
  assert.equal(result.statuses.find((entry) => entry.status === "DELIVERED").count, 0);
  assert.equal(result.statuses.find((entry) => entry.status === "OTHER").count, 3);
  assert.equal(result.recentCompletedOrders, 0);
});
