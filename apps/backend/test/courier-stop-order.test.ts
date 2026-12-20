import assert from "node:assert/strict";
import test from "node:test";
import { optimizeCourierStops } from "../src/modules/customers/courier-stop-order";

test("optimizes the whole directed trip rather than greedily visiting the nearest first", () => {
  const t = [[0, 2, 4, 9], [8, 0, 70, 60], [8, 99, 0, 3], [8, 4, 100, 0]];
  const plan = optimizeCourierStops(t, t, 3, 10);
  assert.deepEqual(plan?.stops.map(s => [s.index, s.arrivalSeconds]), [[2,4],[3,17],[1,31]]);
  assert.equal(plan?.totalDistanceMeters, 11);
});

test("uses shorter road distance as tie break, and stable input order if also tied", () => {
  const t = [[0,1,1], [1,0,1], [1,1,0]];
  assert.deepEqual(optimizeCourierStops(t, [[0,5,1],[1,0,5],[1,1,0]], 2)?.stops.map(s=>s.index), [2,1]);
  assert.deepEqual(optimizeCourierStops(t, t, 2)?.stops.map(s=>s.index), [1,2]);
});

test("does not invent travel time when an assigned road is unreachable", () => {
  const t = [[0,1,null], [null,0,null], [1,1,0]];
  assert.equal(optimizeCourierStops(t,t,2), null);
});

test("malformed, negative or over-limit matrices fail closed", () => {
  assert.equal(optimizeCourierStops([[0, -1],[1,0]], [[0,1],[1,0]], 1), null);
  assert.equal(optimizeCourierStops([[0, NaN],[1,0]], [[0,1],[1,0]], 1), null);
  assert.equal(optimizeCourierStops([], [], 11), null);
});
