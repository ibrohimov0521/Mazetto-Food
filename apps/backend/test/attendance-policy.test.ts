import assert from "node:assert/strict";
import test from "node:test";
import {
  attendanceActions,
  attendanceStateAfter,
  attendanceTransition,
} from "../src/modules/attendance/attendance-policy";

test("attendance transitions accept only start, break, resume and end in order", () => {
  assert.equal(attendanceStateAfter(undefined), "OFF_DUTY");
  assert.equal(attendanceStateAfter("START"), "WORKING");
  assert.equal(attendanceStateAfter("BREAK"), "ON_BREAK");
  assert.equal(attendanceStateAfter("RESUME"), "WORKING");
  assert.equal(attendanceStateAfter("END"), "OFF_DUTY");
  assert.deepEqual(
    attendanceActions.map((a) => attendanceTransition("OFF_DUTY", a)),
    ["WORKING", undefined, undefined, undefined],
  );
  assert.deepEqual(
    attendanceActions.map((a) => attendanceTransition("WORKING", a)),
    [undefined, "ON_BREAK", undefined, "OFF_DUTY"],
  );
  assert.deepEqual(
    attendanceActions.map((a) => attendanceTransition("ON_BREAK", a)),
    [undefined, undefined, "WORKING", "OFF_DUTY"],
  );
});
