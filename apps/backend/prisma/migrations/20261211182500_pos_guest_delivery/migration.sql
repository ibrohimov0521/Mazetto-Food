-- Staff deliveries must not link an account based only on a cashier-typed phone.
ALTER TABLE "customer_orders" ALTER COLUMN "customerId" DROP NOT NULL;
