CREATE TYPE "PaymentCollectionRole" AS ENUM ('CASHIER', 'COURIER');
ALTER TABLE "payments" ADD COLUMN "collectionRole" "PaymentCollectionRole";
