/* global document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3491");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const oldSettings = ["kitchen_pos_orders_enabled", "kitchen_tv_dine_in", "kitchen_tv_takeaway", "kitchen_tv_telegram"].map((key) => ({
  key, value: "true", fallback: "true", isStored: true, isPublic: false, affectsCustomer: false, rule: { kind: "bool" },
}));

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    try {
      await context.addInitScript(() => {
        if (window.localStorage.getItem("tv-fixture-initialized")) return;
        window.localStorage.setItem("tv-fixture-initialized", "true");
        window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: { id: "owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
          tokens: { accessToken: "owner-fixture", tokenType: "Bearer" },
        }));
      });
      const branches = [
        { id: "a", name: "Sergeli", code: "SER", isActive: true },
        { id: "b", name: "Chilonzor", code: "CHI", isActive: true },
        { id: "c", name: "Inactive", code: "BAD", isActive: false },
      ];
      const all = [];
      const requests = [];
      await context.route("**/api/v1/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
        const method = request.method();
        const body = request.postDataJSON();
        const send = (data) => route.fulfill({ json: { success: true, data } });
        if (path === "/branches") return send(branches);
        if (path === "/settings") return send(oldSettings);
        assert.notEqual(path, "/tv-devices/admin/settings", "system settings must not manage TV filters anymore");
        if (path === "/tv-devices/admin" && method === "GET") return send({ devices: all });
        if (path === "/tv-devices/admin" && method === "POST" && body.code === "111111") {
          return route.fulfill({ status: 400, json: { success: false, error: { message: "Ulanish kodi eskirgan." } } });
        }
        if (path.startsWith("/tv-devices/admin")) {
          requests.push({ method, path, body });
          if (method === "DELETE") {
            all.splice(0);
            return send({ revoked: true });
          }
          const device = {
            displaySources: ["WEB", "POS"], displayTypes: ["DINE_IN", "TAKEAWAY"],
            announceTypes: ["DINE_IN", "TAKEAWAY"], ...body, id: "tv-a",
            branchName: branches.find((item) => item.id === body.branchId)?.name, lastSeenAt: null,
          };
          all[0] = device;
          return send(device);
        }
        return send([]);
      });

      const page = await context.newPage();
      const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await page.goto(new URL("/admin/devices", base).href);
      await page.getByRole("heading", { name: "Qurilmalar", exact: true }).waitFor();
      assert.equal(await page.getByRole("heading", { name: "Mazetto TV" }).count(), 0);
      if (width < 768) await page.getByRole("button", { name: "Menyuni ochish" }).click();
      const sidebar = page.locator("#admin-sidebar");
      const desktopLink = sidebar.getByRole("link", { name: "Desktop qurilmalar", exact: true });
      const tvLink = sidebar.getByRole("link", { name: "Televizorlar", exact: true });
      assert.equal(await desktopLink.getAttribute("aria-current"), "page");
      assert.equal(await tvLink.getAttribute("href"), "/admin/tv-devices");
      await tvLink.click();
      await page.waitForURL("**/admin/tv-devices");
      await page.getByRole("heading", { name: "Televizorlar", exact: true }).waitFor();
      if (width >= 768) assert.equal(await tvLink.getAttribute("aria-current"), "page");
      await page.getByRole("heading", { name: "Mazetto TV" }).waitFor();
      await page.getByText("Hali televizor ulanmagan.").waitFor();
      if (process.env.MAZETTO_TV_QA_APK_HREF) {
        assert.equal(await page.getByRole("link", { name: "TV APK yuklash" }).getAttribute("href"), process.env.MAZETTO_TV_QA_APK_HREF);
      } else {
        assert.equal(await page.getByRole("link", { name: "TV APK yuklash" }).count(), 0);
      }
      await page.getByRole("button", { name: "Televizor qo‘shish" }).click();
      let dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: "Filial", exact: true }).click();
      assert.equal(await page.getByRole("option", { name: "Inactive" }).count(), 0);
      await page.getByRole("option", { name: "Sergeli", exact: true }).click();
      await dialog.getByLabel("6 xonali kod").fill("01234");
      assert.equal(await dialog.getByRole("button", { name: "Ulash", exact: true }).isEnabled(), false);
      await dialog.getByLabel("6 xonali kod").fill("111111");
      await dialog.getByRole("button", { name: "Ulash", exact: true }).click();
      await dialog.getByRole("alert").waitFor();
      await dialog.getByLabel("6 xonali kod").fill("012345");
      await dialog.getByRole("button", { name: "Ulash", exact: true }).click();
      await page.getByRole("button", { name: "Televizor · Sergeli: Sozlash" }).waitFor();
      await noOverflow();
      await page.getByRole("button", { name: "Televizor · Sergeli: Sozlash" }).click();
      dialog = page.getByRole("dialog");
      await dialog.getByRole("combobox", { name: "Filial", exact: true }).click();
      await page.getByRole("option", { name: "Chilonzor", exact: true }).click();
      await dialog.getByLabel("Televizor nomi").fill("Zal ekrani");
      await dialog.getByRole("group", { name: "Buyurtma manbalari" }).getByRole("checkbox", { name: "Telegram" }).check();
      await dialog.getByRole("group", { name: "Ekranda ko‘rsatish" }).getByRole("checkbox", { name: "Yetkazib berish" }).check();
      const speech = dialog.getByRole("group", { name: "Ovozda aytish" });
      await speech.getByRole("checkbox", { name: "Zal" }).uncheck();
      await speech.getByRole("checkbox", { name: "Yetkazib berish" }).check();
      await dialog.getByRole("switch").click();
      await dialog.getByRole("button", { name: "Saqlash" }).click();
      await page.getByText("Ovoz o‘chirilgan", { exact: true }).waitFor();
      await page.getByText("Chilonzor", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Zal ekrani: Uzish" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Bekor qilish" }).click();
      assert.equal(requests.length, 2);
      await page.getByRole("button", { name: "Zal ekrani: Uzish" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Televizorni uzish" }).click();
      await page.getByText("Hali televizor ulanmagan.").waitFor();

      await page.goto(new URL("/admin/settings", base).href);
      await page.getByRole("heading", { name: "Oshxona buyurtmalari", exact: true }).waitFor();
      assert.equal(await page.getByRole("heading", { name: /Mazetto TV buyurtma manbalari/ }).count(), 0);
      assert.equal(await page.getByRole("heading", { name: "Oshxona TV", exact: true }).count(), 0);
      await noOverflow();
      assert.deepEqual(requests, [
        { method: "POST", path: "/tv-devices/admin", body: { name: "Televizor · Sergeli", branchId: "a", soundEnabled: true, code: "012345" } },
        { method: "PATCH", path: "/tv-devices/admin/tv-a", body: {
          name: "Zal ekrani", branchId: "b", soundEnabled: false,
          displaySources: ["WEB", "POS", "TELEGRAM"],
          displayTypes: ["DINE_IN", "TAKEAWAY", "DELIVERY"], announceTypes: ["TAKEAWAY", "DELIVERY"],
        } },
        { method: "DELETE", path: "/tv-devices/admin/tv-a", body: null },
      ]);
      const legacy = await page.goto(new URL("/kitchen/tv", base).href);
      assert.equal(legacy?.status(), 404);
      console.log(width + "px: pair validation, edit, unlink confirmation, source filters and legacy removal passed");
    } finally {
      await context.close();
    }
  }
  const stale = await browser.newContext();
  try {
    await stale.addInitScript(() => {
      if (window.sessionStorage.getItem("retired-tv-fixture")) return;
      window.sessionStorage.setItem("retired-tv-fixture", "true");
      window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "retired-tv", roles: ["KITCHEN_TV"], permissions: [], branchId: "a", employeeId: "tv" },
        tokens: { accessToken: "retired-fixture", tokenType: "Bearer" },
      }));
    });
    await stale.route("**/api/v1/auth/logout", (route) => route.abort());
    const page = await stale.newPage();
    await page.goto(new URL("/login", base).href);
    await page.waitForURL("**/access-denied");
    await page.getByRole("button", { name: "Hisobdan chiqish" }).click();
    await page.waitForURL("**/login");
    assert.equal(await page.evaluate(() => window.localStorage.getItem("mazetto.auth.session")), null);
    console.log("Retired login signs out and returns to ordinary login even when logout is offline");
  } finally {
    await stale.close();
  }
} finally {
  await browser.close();
}
