ALTER TABLE "telegram_bot_users"
  ALTER COLUMN "marketingOptIn" SET DEFAULT TRUE;

-- Preserve explicit opt-outs while enabling users who have not changed their marketing preference.
UPDATE "telegram_bot_users"
SET "marketingOptIn" = TRUE
WHERE "marketingPreferenceMessageId" = 0
  AND "telegramUserId" = "chatId"
  AND "chatId" ~ '^[1-9][0-9]{0,19}$';
