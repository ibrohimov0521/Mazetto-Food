ALTER TABLE "tv_devices"
  ADD COLUMN "displaySources" "OrderSource"[] NOT NULL DEFAULT ARRAY['WEB', 'POS']::"OrderSource"[],
  ADD COLUMN "displayTypes" "OrderType"[] NOT NULL DEFAULT ARRAY['DINE_IN', 'TAKEAWAY']::"OrderType"[],
  ADD COLUMN "announceTypes" "OrderType"[] NOT NULL DEFAULT ARRAY['DINE_IN', 'TAKEAWAY']::"OrderType"[];

-- Copy the previously effective source filters once. Existing devices keep
-- their branch and sound switch; future per-device edits remain independent.
UPDATE "tv_devices" AS device
SET "displaySources" = array_remove(ARRAY[
  CASE WHEN settings."telegram" THEN 'TELEGRAM'::"OrderSource" END,
  CASE WHEN settings."web" THEN 'WEB'::"OrderSource" END,
  CASE WHEN settings."pos" THEN 'POS'::"OrderSource" END
], NULL)
FROM "tv_display_settings" AS settings
WHERE settings."tenantId" = device."tenantId";
