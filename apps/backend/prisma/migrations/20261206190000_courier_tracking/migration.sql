CREATE TABLE "courier_tracking" (
  "customerOrderId" TEXT NOT NULL,
  "courierId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "accuracyMeters" DOUBLE PRECISION,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "courier_tracking_pkey" PRIMARY KEY ("customerOrderId"),
  CONSTRAINT "courier_tracking_customerOrderId_fkey" FOREIGN KEY ("customerOrderId")
    REFERENCES "customer_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "courier_tracking_coordinates_check" CHECK (
    ("latitude" IS NULL AND "longitude" IS NULL)
    OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL
        AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
  ),
  CONSTRAINT "courier_tracking_accuracy_check" CHECK (
    "accuracyMeters" IS NULL OR "accuracyMeters" BETWEEN 0 AND 100000
  )
);

CREATE INDEX "courier_tracking_updatedAt_idx" ON "courier_tracking"("updatedAt");

-- Lifecycle mutations from any writer must revoke consent and discard the point.
-- The row lock used by GPS start/update/stop is the same orders row.
CREATE FUNCTION clear_courier_tracking_on_order_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."servedById" IS DISTINCT FROM OLD."servedById"
     OR NEW."branchId" IS DISTINCT FROM OLD."branchId"
     OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
     OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."status" IS DISTINCT FROM OLD."status"
  THEN
    DELETE FROM "courier_tracking" t USING "customer_orders" c
    WHERE c."orderId" = NEW."id" AND t."customerOrderId" = c."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "orders_clear_courier_tracking"
AFTER UPDATE OF "servedById", "branchId", "tenantId", "type", "status" ON "orders"
FOR EACH ROW EXECUTE FUNCTION clear_courier_tracking_on_order_change();
