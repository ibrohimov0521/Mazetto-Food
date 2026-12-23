import test from "node:test";
import assert from "node:assert/strict";
import { summarizeKitchenQueue } from "./monitoring-summary.mjs";
const site = (id, tenantId, count = 3, more = {}) => ({
  id, tenantId, isActive: true, businessDataAvailable: true, agentStatus: "ONLINE",
  lastHeartbeatAt: "2026-12-23T10:00:00Z", heartbeat: { totals: { kitchenQueue: count } }, ...more,
});
test("two endpoints of one tenant contribute the freshest scoped queue once", () => {
  assert.deepEqual(summarizeKitchenQueue([site("a1", "a", 3), site("a2", "a", 4, { lastHeartbeatAt: "2026-12-23T10:01:00Z" }), site("b", "b", 2)]), { complete: true, queue: 6 });
});
test("failed duplicate does not invalidate a fresh scoped endpoint; unbound or missing tenant does", () => {
  const failed = site("a2", "a", 99, { agentStatus: "OFFLINE" });
  assert.deepEqual(summarizeKitchenQueue([failed, site("a1", "a")]), { complete: true, queue: 3 });
  assert.deepEqual(summarizeKitchenQueue([site("a1", "a"), site("x", null, 99)]), { complete: false, queue: 3 });
  assert.deepEqual(summarizeKitchenQueue([failed, site("x", "x", 8, { businessDataAvailable: false })]), { complete: false, queue: 0 });
});
