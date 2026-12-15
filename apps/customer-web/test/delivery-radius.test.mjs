import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { deliveryPointCoverage, normalizeDeliveryRadius } from "../lib/delivery-radius.mjs";

const branch = { latitude: 41.23, longitude: 69.21 };
test("orders configured rings and uses the authoritative maximum", () => {
  deepEqual(normalizeDeliveryRadius(branch, [{ maxKm: 5, fee: "5000" }, { maxKm: 2, fee: 0 }, { maxKm: 8, fee: 9000 }], 7), {
    rings: [{ maxKm: 2, fee: 0 }, { maxKm: 5, fee: 5000 }, { maxKm: 7, fee: null }],
    maxKm: 7, extentKm: 7,
  });
});
test("draws an advertised legacy tier without implying a delivery limit", () => {
  deepEqual(normalizeDeliveryRadius(branch, [{ maxKm: 2, fee: 0 }]), {
    rings: [{ maxKm: 2, fee: 0 }], maxKm: null, extentKm: 2,
  });
});
test("does not invent a center, fee or radius from absent/invalid values", () => {
  equal(normalizeDeliveryRadius(null, [{ maxKm: 2, fee: 0 }], 5), null);
  equal(normalizeDeliveryRadius({ latitude: 0, longitude: 0 }, [], 5), null);
  equal(normalizeDeliveryRadius(branch, [{ maxKm: 2, fee: "" }, { maxKm: -1, fee: 10 }]), null);
});
test("draws an isolated boundary but no fee where no price tier is configured", () => {
  deepEqual(normalizeDeliveryRadius(branch, [], 6), {
    rings: [{ maxKm: 6, fee: null }], maxKm: 6, extentKm: 6,
  });
});

test("quotes the first matching tier and accepts coordinates on its boundary", () => {
  const pointAtKm = (km) => ({ latitude: branch.latitude + km * 180 / (6371 * Math.PI), longitude: branch.longitude });
  const tiers = [{ maxKm: 2, fee: 0 }, { maxKm: 5, fee: 12000 }];
  deepEqual(deliveryPointCoverage(pointAtKm(2), branch, tiers, 5), { inside: true, fee: 0 });
  deepEqual(deliveryPointCoverage(pointAtKm(5), branch, tiers, 5), { inside: true, fee: 12000 });
  deepEqual(deliveryPointCoverage(pointAtKm(5.001), branch, tiers, 5), { inside: false, fee: null });
  equal(deliveryPointCoverage(pointAtKm(5.001), branch, tiers), null);
});
