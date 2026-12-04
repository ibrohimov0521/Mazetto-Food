export const telegramChatOrderLabel = "🍽 Chatda buyurtma";

export function telegramMenuUrl(): string | null {
  const configured = process.env.TELEGRAM_MINI_APP_URL?.trim();
  const customerBot = (
    process.env.TELEGRAM_CUSTOMER_BOT_URL || process.env.TELEGRAM_BOT_URL
  )
    ?.trim()
    .toLowerCase()
    .replace(/\/$/, "");
  const value =
    configured ??
    (customerBot === "https://t.me/mazettofoodbot"
      ? "https://mazettofood.uz/telegram"
      : "");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (/^\/(?:uz\/?|ru\/?)?$/.test(url.pathname)) url.pathname = "/telegram";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

export function telegramWidgetEnabled() {
  const setting = process.env.TELEGRAM_MENU_WIDGET_ENABLED;
  return (
    Boolean(telegramMenuUrl()) && (setting === undefined || setting === "true")
  );
}
