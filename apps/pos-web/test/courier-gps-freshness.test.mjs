import assert from "node:assert/strict";
import test from "node:test";
import { gpsFreshnessRemaining, isCurrentGpsFix } from "../components/courier/courier-gps-freshness.mjs";

const now = Date.parse("2026-12-21T08:10:00.000Z");
const atAge = (age) => new Date(now - age).toISOString();

for (const [age, remaining] of [[0,30000],[10000,20000],[28000,2000],[29900,100],[30000,0],[31000,0],[60000,0]]) {
  test('courier GPS sample at age '+age+'ms', () => assert.equal(gpsFreshnessRemaining(atAge(age), now),remaining));
}
test("route delivery delay consumes remaining GPS life; invalid clocks cannot pin a route", () => {
  const fix = atAge(21500);
  assert.equal(gpsFreshnessRemaining(fix,now+9500),0);
  assert.equal(gpsFreshnessRemaining(undefined,now),0);
  assert.equal(gpsFreshnessRemaining(atAge(-30001),now),0);
});
test("a late older fix cannot replace a newer fix", () => {
  assert.equal(isCurrentGpsFix(atAge(8000),now),false);
  assert.equal(isCurrentGpsFix(atAge(0),now),true);
  assert.equal(isCurrentGpsFix(atAge(-100),now),true);
});
