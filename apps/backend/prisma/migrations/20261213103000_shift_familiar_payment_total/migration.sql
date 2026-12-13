-- FAMILIAR is a newly introduced, separately reported paid tender.
-- Do not recalculate or relabel any closed shift's frozen sales or Other total.
ALTER TABLE "shifts"
ADD COLUMN "familiarTotal" DECIMAL(12, 2) NOT NULL DEFAULT 0;
