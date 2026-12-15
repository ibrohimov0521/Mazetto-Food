import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NotFoundException } from "@nestjs/common";
import { PERMISSIONS } from "../src/common/auth/permissions";
import { PERMISSIONS_KEY } from "../src/common/decorators/permissions.decorator";
import type { AuthenticatedUser } from "../src/common/types/authenticated-user";
import { TelegramCampaignController } from "../src/modules/telegram/telegram-campaign.controller";
import { TelegramCampaignService } from "../src/modules/telegram/telegram-campaign.service";
import type { TelegramCampaignWorker } from "../src/modules/telegram/telegram-campaign.worker";
import type { PrismaService } from "../src/prisma/prisma.service";

const actor: AuthenticatedUser = {
  id: "admin-1", roles: ["SUPER_ADMIN"], permissions: [PERMISSIONS.HOMEPAGE_MANAGE], isGlobalScope: true,
};
const tenantId = "tenant-a";
const campaignId = "750e8400-e29b-41d4-a716-446655440000";

function makeService(options: { campaign?: { id: string; cancelledAt: Date | null } | null; counts?: { pending: number; inFlight: number } } = {}) {
  const audit: unknown[] = [];
  const writes: unknown[] = [];
  let paused = false;
  const database = {
    restaurantTenant: { findMany: async () => [{ id: tenantId }] },
    branch: {},
    telegramCampaignQueueControl: {
      findUnique: async () => ({ isPaused: paused, notBefore: null, updatedAt: new Date("2026-12-15T00:00:00Z") }),
      upsert: async (args: { create: { isPaused: boolean }; update: { isPaused: boolean }; select: unknown }) => {
        paused = args.update.isPaused;
        return { isPaused: paused, updatedAt: new Date("2026-12-15T00:00:01Z") };
      },
    },
    telegramCampaign: {
      findFirst: async () => options.campaign === undefined ? { id: campaignId, cancelledAt: null } : options.campaign,
      updateMany: async () => ({ count: 1 }),
    },
    auditLog: { create: async (args: unknown) => { audit.push(args); return args; } },
    $queryRaw: async () => [options.counts ?? { pending: 2, inFlight: 1 }],
    $executeRaw: async () => { writes.push("cancel-pending"); return 2; },
    $transaction: async (callback: (tx: unknown) => unknown) => callback(database),
  };
  return { service: new TelegramCampaignService(database as unknown as PrismaService), audit, writes, database };
}

test("queue controls and campaign cancellation stay under the homepage admin permission", () => {
  assert.deepEqual(Reflect.getMetadata(PERMISSIONS_KEY, TelegramCampaignController), [PERMISSIONS.HOMEPAGE_MANAGE]);
});

test("admin pause is persistent and writes an audit entry in the same transaction", async () => {
  const { service, audit } = makeService();
  const paused = await service.setQueuePaused(actor, { paused: true });
  assert.deepEqual(paused, { paused: true, changed: true, updatedAt: "2026-12-15T00:00:01.000Z" });
  assert.equal(audit.length, 1);
  assert.deepEqual((audit[0] as { data: Record<string, unknown> }).data, {
    userId: actor.id, tenantId, action: "TELEGRAM_CAMPAIGN_QUEUE_PAUSED",
    entity: "TelegramCampaignQueue", entityId: tenantId, metadata: { previousPaused: false, paused: true },
  });
  assert.deepEqual(await service.setQueuePaused(actor, { paused: true }), { paused: true, changed: false });
  assert.equal(audit.length, 1);
});

test("campaign cancellation only cancels pending recipients and audits in-flight work", async () => {
  const { service, audit, writes } = makeService();
  const result = await service.cancel(actor, campaignId);
  assert.deepEqual(result, { cancelled: true, alreadyCancelled: false, pendingCancelled: 2, inFlight: 1 });
  assert.deepEqual(writes, ["cancel-pending"]);
  assert.deepEqual((audit[0] as { data: Record<string, unknown> }).data, {
    userId: actor.id, tenantId, action: "TELEGRAM_CAMPAIGN_CANCELLED",
    entity: "TelegramCampaign", entityId: campaignId, metadata: { pendingCancelled: 2, inFlight: 1 },
  });
});

test("campaign outside the active tenant is hidden and cannot be cancelled", async () => {
  const { service, audit, writes } = makeService({ campaign: null });
  await assert.rejects(service.cancel(actor, campaignId), NotFoundException);
  assert.deepEqual(audit, []);
  assert.deepEqual(writes, []);
});

test("campaign creation and queue resume wake the worker without waiting for the delivery", async () => {
  let wakes = 0;
  const worker = { tick: () => { wakes += 1; return new Promise<void>(() => {}); } };
  const { service } = makeService();
  service.create = async () => ({ id: campaignId });
  const controller = new TelegramCampaignController(service, worker as unknown as TelegramCampaignWorker);
  await controller.setQueue(actor, { paused: true });
  assert.equal(wakes, 0);
  await controller.setQueue(actor, { paused: false });
  assert.equal(wakes, 1);
  await controller.setQueue(actor, { paused: false });
  assert.equal(wakes, 1);
  assert.deepEqual(await controller.create(actor, {}), { id: campaignId });
  assert.equal(wakes, 2);
  service.create = async () => { throw new Error("queue write failed"); };
  await assert.rejects(controller.create(actor, {}), /queue write failed/);
  assert.equal(wakes, 2);
});
