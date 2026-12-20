import assert from "node:assert/strict";
import test from "node:test";
import { adminShiftListHref, adminShiftParams, readAdminShiftFilters } from "../lib/admin-shift-filters.ts";

test("admin shift list keeps archive, status, branch, range and page when returning from history", () => {
  const search = new URLSearchParams({
    shiftId: "shift-47", view: "archive", status: "CLOSED", branchId: "branch-a",
    from: "2026-12-14", to: "2026-12-19", offset: "25",
  });
  const params = adminShiftParams(readAdminShiftFilters(search));
  assert.equal(adminShiftListHref(params), "/admin/shifts?view=archive&status=CLOSED&branchId=branch-a&from=2026-12-14&to=2026-12-19&offset=25");
});

test("unrecognized or invalid history parameters cannot change the return route or shift filters", () => {
  const search = new URLSearchParams({
    view: "archive", status: "OPEN", offset: "-25", from: "2026-02-31", to: "invalid",
    returnTo: "https://example.test/other",
  });
  assert.equal(adminShiftListHref(adminShiftParams(readAdminShiftFilters(search))), "/admin/shifts?view=archive");
  assert.equal(readAdminShiftFilters(new URLSearchParams("offset=27")).offset, 0);
  assert.equal(readAdminShiftFilters(new URLSearchParams("offset=2147483650")).offset, 0);
});
