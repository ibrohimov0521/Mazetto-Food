/* global document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:39988").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const width of [320, 390, 430, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 780 }, hasTouch: width < 768 });
    let linked = true;
    let fail = width === 320;
    const requests = [];
    await page.route("**/*", (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.hostname === "telegram.org" && url.pathname === "/js/telegram-web-app.js")
        return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"profile-test-only",ready(){},expand(){}}};' });
      if (url.origin !== origin) return route.abort();
      const action = url.pathname.split("/api/v1/telegram/mini-app/")[1];
      if (!action) return req.method() !== "GET" ? route.abort() : route.continue();
      requests.push(action);
      assert.equal(req.method(), "POST");
      assert.deepEqual(req.postDataJSON(), { initData: "profile-test-only" });
      const respond = (data) => route.fulfill({ json: { success: true, data } });
      if (action === "menu") return respond({ products: [], cart: null, linked, botLink: "https://t.me/mazettofoodbot" });
      if (action === "profile" && fail) {
        fail = false;
        return route.fulfill({ status: 401, json: { success: false, message: "fixture error" } });
      }
      if (action === "profile") return respond({
        name: "Sinov ism", phone: "+998901000000", addresses: [{ id: "home", label: "Sinov uyi", address: "Sinov ko‘chasi" }],
        favorites: [{ id: "food", name: "Sinov lavashi" }],
      });
      if (action === "checkout/orders") return respond([]);
      throw new Error("Unexpected Mini App action: " + action);
    });
    await page.goto(origin + "/telegram");
    const trigger = page.getByRole("button", { name: "Profil", exact: true });
    await trigger.waitFor();
    assert.deepEqual(requests, ["menu"]);
    const size = await trigger.boundingBox();
    assert.ok(size.width >= 44 && size.height >= 44);
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Profil" });
    if (width === 320) {
      await dialog.getByRole("alert").waitFor();
      assert.equal(await dialog.getByText("Sinov ism").count(), 0);
      await dialog.getByRole("button", { name: "Qayta urinish" }).click();
    }
    await dialog.getByText("Sinov ism").waitFor();
    await dialog.getByText("+998901000000").waitFor();
    assert.equal(await dialog.getByText("Sinov ko‘chasi").isVisible(), false);
    await dialog.getByText("Oxirgi saqlangan manzillar").click();
    await dialog.getByText("Sinov ko‘chasi").waitFor();
    await dialog.getByText("Oxirgi sevimli mahsulotlar").click();
    await dialog.getByText("Sinov lavashi").waitFor();
    assert.match(await dialog.getByRole("link", { name: "Yordam uchun qo‘ng‘iroq qilish" }).getAttribute("href"), /^tel:/);
    await dialog.getByRole("button", { name: "Русский" }).click();
    await page.getByRole("dialog", { name: "Профиль" }).waitFor();
    assert.equal(requests.filter(action => action === "profile").length, width === 320 ? 2 : 1);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Профиль");
    await page.getByRole("button", { name: "Профиль", exact: true }).click();
    const orders = page.waitForRequest(r => r.url().endsWith("/checkout/orders"));
    await page.getByRole("dialog").getByRole("button", { name: "История заказов" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await orders;
    linked = false;
    const beforeUnlinked = requests.filter(action => action === "profile").length;
    await page.reload();
    await page.getByRole("button", { name: "Профиль", exact: true }).click();
    await page.getByRole("link", { name: "Привязать телефон в боте" }).waitFor();
    assert.equal(requests.filter(action => action === "profile").length, beforeUnlinked);
    assert.equal(await page.getByText("Sinov ism").count(), 0);
    await page.close();
    console.log(width + ": compact, private/lazy profile, localization, support, orders and unlinked state");
  }
} finally {
  await browser.close();
}
