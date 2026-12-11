import "reflect-metadata";
import assert from "node:assert/strict";
import test from "node:test";
import { Module, ValidationPipe } from "@nestjs/common";
import { NestFactory, Reflector } from "@nestjs/core";
import { PermissionsGuard } from "../src/common/guards/permissions.guard";
import type { AuthenticatedRequest } from "../src/common/types/authenticated-user";
import { BulkUpdateOrderStatusDto, UpdateOrderStatusDto } from "../src/modules/orders/dto/order-status.dto";
import { OrderActionService } from "../src/modules/orders/order-action.service";
import { OrdersController } from "../src/modules/orders/orders.controller";
import { OrdersService } from "../src/modules/orders/orders.service";

test("admin status HTTP routes keep strict retry keys for details and forward bulk options", async () => {
  const actor = {
    id: "admin-example",
    isGlobalScope: true,
    roles: ["SUPER_ADMIN"],
    permissions: ["*"],
  };
  const requests: unknown[][] = [];
  const service = {
    updateStatus: (...args: unknown[]) => {
      requests.push(args);
      return { id: "example-order", status: "READY" };
    },
    bulkUpdateStatus: (...args: unknown[]) => {
      requests.push(args);
      return { updatedCount: 1, failedCount: 0 };
    },
  };
  @Module({
    controllers: [OrdersController],
    providers: [
      { provide: OrdersService, useValue: service },
      { provide: OrderActionService, useValue: {} },
    ],
  })
  class TestModule {}
  // tsx compiles decorators but does not emit design type metadata like Nest's
  // production compiler. Supply only the metadata relevant to these routes.
  Reflect.defineMetadata("design:paramtypes", [OrdersService, OrderActionService], OrdersController);
  Reflect.defineMetadata(
    "design:paramtypes",
    [String, UpdateOrderStatusDto, Object, String, String],
    OrdersController.prototype,
    "updateStatus",
  );
  Reflect.defineMetadata(
    "design:paramtypes",
    [BulkUpdateOrderStatusDto, Object, String],
    OrdersController.prototype,
    "bulkUpdateStatus",
  );

  const app = await NestFactory.create(TestModule, { logger: false });
  app.use((req: AuthenticatedRequest, _res: unknown, next: () => void) => {
    req.user = actor;
    next();
  });
  app.useGlobalGuards(new PermissionsGuard(new Reflector()));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  await app.listen(0, "127.0.0.1");
  try {
    const base = await app.getUrl();
    const patch = (path: string, body: object, key?: string) =>
      fetch(base + path, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          "x-correlation-id": "status-test",
          ...(key ? { "idempotency-key": key } : {}),
        },
        body: JSON.stringify(body),
      });
    const dto = { status: "READY", expectedVersion: 2, force: true };
    const rejected = await patch("/orders/example-order/status", dto);
    assert.equal(rejected.status, 400);
    assert.match(await rejected.text(), /Idempotency-Key/);
    assert.equal(requests.length, 0);
    const updated = await patch("/orders/example-order/status", dto, "test-admin-123");
    assert.equal(updated.status, 200);
    assert.deepEqual(await updated.json(), { id: "example-order", status: "READY" });
    const bulk = await patch("/orders/bulk/status", {
      orderIds: ["example-order"], status: "READY", confirm: true, force: true,
    });
    assert.equal(bulk.status, 200);
    assert.deepEqual(await bulk.json(), { updatedCount: 1, failedCount: 0 });
    const [detailRequest, bulkRequest] = requests;
    assert.equal(detailRequest?.[0], "example-order");
    assert.ok(detailRequest?.[1] instanceof UpdateOrderStatusDto);
    assert.deepEqual(detailRequest?.[3], {
      expectedVersion: 2,
      idempotencyKey: "test-admin-123",
      correlationId: "status-test",
      source: "API",
    });
    assert.ok(bulkRequest?.[0] instanceof BulkUpdateOrderStatusDto);
    assert.equal(bulkRequest[0].force, true);
  } finally {
    await app.close();
  }
});

