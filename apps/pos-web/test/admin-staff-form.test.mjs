import test from "node:test";
import assert from "node:assert/strict";
import { hasResolvedBundleVariant } from "../components/admin/admin-bundle-variant.ts";
import { needsBranch, sameRoles, snapshotStaffForm, staffCapabilities, toggleRole } from "../components/admin/admin-staff-form.ts";
import { formatStaffWholeMoney, formatStaffTransferMoney } from "../lib/staff-money.ts";

test("staff form preserves explicit role policy and allows removing its last selected role", () => {
  assert.equal(needsBranch(["CASHIER"]), true);
  assert.equal(needsBranch("CASHIER", [{ code: "CASHIER", isBranchScoped: false }]), false);
  assert.deepEqual(staffCapabilities({ code: "WAITER" }), { management: false, operational: true });
  const form = { name: "QA", roleCodes: ["WAITER"] };
  assert.deepEqual(toggleRole(form, "WAITER", false), { name: "QA", roleCodes: [] });
  assert.deepEqual(toggleRole(form, "WAITER", true), form);
  assert.ok(sameRoles(["WAITER", "CASHIER"], ["CASHIER", "WAITER"]));
  assert.equal(snapshotStaffForm({ ...form, roleCodes: ["WAITER", "CASHIER"] }),
    snapshotStaffForm({ ...form, roleCodes: ["CASHIER", "WAITER"] }));
});
test("a bundle link needs its exact active choice whenever the product has multiple sizes", () => {
  const small = { id: "025", isDefault: true };
  const large = { id: "050", isDefault: false };
  assert.equal(hasResolvedBundleVariant({}, undefined), false);
  assert.equal(hasResolvedBundleVariant({}, { variants: [] }), true);
  assert.equal(hasResolvedBundleVariant({}, { variants: [small] }), true);
  assert.equal(hasResolvedBundleVariant({}, { variants: [small, large] }), false);
  assert.equal(hasResolvedBundleVariant({ componentVariantId: "050" }, { variants: [small, large] }), true);
  assert.equal(hasResolvedBundleVariant({ componentVariantId: "050" }, { variants: [small, { ...large, isAvailable: false }] }), false);
});
test("staff receipt totals and fractional transfers keep their different formats", () => {
  assert.equal(formatStaffWholeMoney("1200000.50"), new Intl.NumberFormat("uz-UZ").format(1200001) + " so'm");
  assert.equal(formatStaffTransferMoney("1200000.50"), new Intl.NumberFormat("uz-UZ", { maximumFractionDigits: 2 }).format(1200000.5) + " so'm");
});
