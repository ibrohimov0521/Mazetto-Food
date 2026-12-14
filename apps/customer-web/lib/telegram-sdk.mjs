/** Load the official bridge after hydration; a stalled CDN must not block React. */
const TELEGRAM_SDK_URL = "https://telegram.org/js/telegram-web-app.js?65";
const TELEGRAM_SDK_TIMEOUT_MS = 8000;
const BRIDGE_ERROR = "Telegram bilan bog‘lanib bo‘lmadi. Qayta urinib ko‘ring.";
let pendingBridge;
let bridgeAttempt = 0;

export function loadTelegramBridge(
  browser,
  doc,
  timeoutMs = TELEGRAM_SDK_TIMEOUT_MS,
) {
  if (browser.Telegram?.WebApp) return Promise.resolve();
  if (pendingBridge) return pendingBridge;

  pendingBridge = new Promise((resolve, reject) => {
    const script = doc.createElement("script");
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      if (ok) resolve();
      else {
        script.remove();
        reject(new Error(BRIDGE_ERROR));
      }
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    // A detached script may still own a stalled browser request.
    // A manual retry must be able to start a fresh request.
    const attempt = bridgeAttempt++;
    script.src = attempt ? TELEGRAM_SDK_URL + "&retry=" + attempt : TELEGRAM_SDK_URL;
    script.async = true;
    script.onload = () => finish(Boolean(browser.Telegram?.WebApp));
    script.onerror = () => finish(false);
    try {
      doc.head.appendChild(script);
    } catch {
      finish(false);
    }
  }).finally(() => {
    pendingBridge = undefined;
  });
  return pendingBridge;
}
