-- Optional public Telegram display fields; does not change marketing consent.
ALTER TABLE "telegram_bot_users" ADD COLUMN "displayName" TEXT, ADD COLUMN "username" TEXT;
