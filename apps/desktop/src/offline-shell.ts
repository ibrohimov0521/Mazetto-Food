function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character] ?? character);
}

export type DesktopPanelFailure = "startup" | "navigation" | "renderer";

export function isDesktopPanelOrigin(url: string, allowedOrigin: string): boolean {
  try {
    const target = new URL(url);
    return (target.protocol === "http:" || target.protocol === "https:") && target.origin === allowedOrigin;
  } catch {
    return false;
  }
}

export function shouldRecoverDesktopNavigation(mainFrame: boolean, code: number, url: string, allowedOrigin: string): boolean {
  // Chromium's ERR_ABORTED is also emitted for normal interrupted navigation.
  return mainFrame && Number.isInteger(code) && code < 0 && code !== -3 && isDesktopPanelOrigin(url, allowedOrigin);
}

const failureLabels: Record<DesktopPanelFailure, { title: string; code: string }> = {
  startup: { title: "Mahalliy panel ochilmadi", code: "MZ-SHELL-BOOT" },
  navigation: { title: "Panel sahifasi yuklanmadi", code: "MZ-SHELL-NAV" },
  renderer: { title: "Panel oynasi ishini to‘xtatdi", code: "MZ-SHELL-RENDER" },
};

/** A self-contained recovery screen: no IPC, file URLs, or inline scripts. */
export function offlineShellUrl(uiUrl: string, statusUrl: string, failure: DesktopPanelFailure = "startup"): string {
  const label = failureLabels[failure];
  let reloadLink = "";
  try {
    const target = new URL(uiUrl);
    if (target.protocol === "http:" || target.protocol === "https:") {
      reloadLink = `<a class="primary" href="${escapeHtml(target.href)}">Qayta urinish</a>`;
    }
  } catch {
    // Keep restart guidance when no usable panel URL was configured.
  }
  const html = `<!doctype html>
<html lang="uz"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>MAZETTO Desktop</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f8f4;color:#093d3b;font:15px/1.5 system-ui,sans-serif;padding:18px}
main{width:min(100%,500px);padding:clamp(20px,5vw,32px);background:#fff;border:1px solid #d6e2e0;border-radius:24px}
.brand{display:flex;align-items:center;gap:10px;font-size:13px;font-weight:700}
.brand-mark{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#075f59;color:#fff}
h1{margin:16px 0 8px;font-size:23px;line-height:1.25}p{margin:0;color:#415d59}
.payment-notice{margin:12px 0 16px;padding:12px;border-inline-start:3px solid #a86611;border-radius:8px;background:#fff4db;color:#4b3312}
.payment-notice strong{display:block;font-weight:750}
.payment-notice p{margin-top:4px;color:inherit}
.restart-guidance{margin-top:12px}
.support-code{margin-top:12px;font-size:13px}
.actions{display:flex;align-items:center;gap:12px;margin-top:16px;flex-wrap:wrap}
.primary{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 22px;border-radius:999px;background:#ffd83d;color:#093d3b;text-decoration:none;font-weight:700}
.primary:hover{background:#f4c824}
details{margin-top:14px;border-top:1px solid #d6e2e0;padding-top:10px;color:#415d59}
summary{cursor:pointer;font-weight:650}code{display:block;margin-top:7px;overflow-wrap:anywhere;font-size:12px}
a:focus-visible,summary:focus-visible{outline:2px solid #126962;outline-offset:3px}
</style></head><body>
<main aria-labelledby="offline-heading">
  <div class="brand"><span class="brand-mark" aria-hidden="true">M</span>MAZETTO DESKTOP</div>
  <h1 id="offline-heading">${label.title}</h1>
  <aside class="payment-notice" aria-label="To‘lov bo‘yicha ogohlantirish">
    <strong>To‘lov natijasi noma’lum bo‘lsa</strong>
    <p>Pulni qayta qabul qilmang. Panel ochilgach, avval buyurtma tarixini va to‘lov holatini tekshiring.</p>
  </aside>
  ${reloadLink ? `<div class="actions">${reloadLink}</div>` : ""}
  <p class="restart-guidance">Panel qayta ochilmasa, ilovani yoping va qayta ishga tushiring.</p>
  <p class="support-code">Yordam kodi: ${label.code}</p>
  <details><summary>Diagnostika</summary><p>Mahalliy holat manzili:</p><code>${escapeHtml(statusUrl)}</code></details>
</main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
