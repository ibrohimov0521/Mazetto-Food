import assert from "node:assert/strict";
import test from "node:test";
import { Prisma } from "@prisma/client";
import { CustomerOrderEngineService } from "../src/modules/customers/customer-order-engine.service";
import { OnlineOrderTypeDto } from "../src/modules/customers/dto/customer.dto";
import type { DeliveryTier } from "../src/modules/settings/setting-rules";

function price(tiers: DeliveryTier[], hasBranch = true, freeMeters = 1000) {
  const service = new CustomerOrderEngineService({
    branch: { findFirst: async (args: { where: unknown }) => {
      assert.deepEqual(args.where, { id: "branch", tenantId: "tenant" });
      return hasBranch ? { latitude: new Prisma.Decimal(41), longitude: new Prisma.Decimal(69) } : null;
    } },
  } as never, {} as never, {} as never, {} as never, {
    getDeliveryPolicy: async () => ({ tiers, legacyFlatFee: 20000, legacyFreeMeters: freeMeters }),
  } as never);
  return (service as unknown as {
    resolveDeliveryFee(tenant: string, type: OnlineOrderTypeDto, branch: string, location?: {
      latitude: number; longitude: number;
    }): Promise<Prisma.Decimal>;
  }).resolveDeliveryFee.bind(service);
}
const pin = (km: number) => ({ latitude: 41 + km / 6371 * 180 / Math.PI, longitude: 69 });
test("the one-kilometer free tier uses precise distance and max radius is enforced", async () => {
  const fee = price([{ maxKm: 1, fee: 0 }, { maxKm: 2, fee: 6000 }]);
  const quote = (km: number) => fee("tenant", OnlineOrderTypeDto.DELIVERY, "branch", pin(km));
  assert.equal((await quote(0.999)).toString(), "0");
  assert.equal((await quote(1)).toString(), "0");
  assert.equal((await quote(1.01)).toString(), "6000");
  assert.equal((await quote(2)).toString(), "6000");
  await assert.rejects(quote(2.001), /tashqarida/);
  await assert.rejects(fee("tenant", OnlineOrderTypeDto.DELIVERY, "branch"), /manzilini/);
  assert.equal((await fee("tenant", OnlineOrderTypeDto.PICKUP, "branch")).toString(), "0");
});
test("missing center is rejected only for custom radius plans; legacy remains usable", async () => {
  await assert.rejects(price([{ maxKm: 1, fee: 0 }], false)("tenant", OnlineOrderTypeDto.DELIVERY, "branch", pin(0.8)), /joyi|manzili/);
  assert.equal((await price([], false)("tenant", OnlineOrderTypeDto.DELIVERY, "branch", pin(0.8))).toString(), "20000");
  assert.equal((await price([], true, 0)("tenant", OnlineOrderTypeDto.DELIVERY, "branch", pin(0))).toString(), "20000");
});
