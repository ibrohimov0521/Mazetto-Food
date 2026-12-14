/* global window, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3941").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const path = "/homepage/telegram-campaigns";
const rows = [
  { id: "qaAudienceAlpha", name: "Madina QA", linked: true, lastSeenAt: "2026-12-14T10:00:00Z" },
  { id: "qaAudienceBravo", name: "Aziza QA", linked: true, lastSeenAt: "2026-12-14T09:00:00Z" },
];

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: "block" });
    let delivered = 0;
    let selection;
    let listed;
    await context.addInitScript(() => {
      window.localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "owner", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "owner-fixture", tokenType: "Bearer" },
      }));
    });
    await context.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();
      const key = url.pathname.slice("/api/v1".length);
      const send = data => route.fulfill({ json: { success: true, data } });
      if (key === path + "/audience") {
        listed = Object.fromEntries(url.searchParams);
        const scoped = rows.filter(row => row.name.toLowerCase().includes((listed.q ?? "").toLowerCase()));
        if (listed.sort === "name") scoped.sort((a, b) => a.name.localeCompare(b.name));
        return send({ rows: scoped, eligibleTotal: rows.length, total: scoped.length, size: 40, page: 1 });
      }
      if (key === path + "/preview") {
        selection = req.postDataJSON();
        return send({ digest: "d".repeat(64), count: selection.mode === "ALL" ? 2 : selection.ids.length });
      }
      if (key === path && req.method() === "POST") {
        assert.match(req.headers()["content-type"], /^multipart\/form-data; boundary=/);
        const data = req.postData();
        assert.match(data, /filename="offer\.pdf"/);
        assert.match(data, /Test aksiya/);
        assert.match(data, /"ids":\["qaAudienceAlpha"\]/);
        delivered++;
        return send({ id: "local" });
      }
      if (key === path) return send(delivered ? [{ id: "local", createdAt: "2026-12-14T10:00:00Z", summary: "Test aksiya", fileName: "offer.pdf", total: 1, sent: 0, pending: 1, failed: 0, uncertain: 0 }] : []);
      if (key === "/homepage/sections") return send({ products: [], categories: [] });
      return send([]);
    });
    try {
      const page = await context.newPage();
      await page.goto(origin + "/admin/homepage");
      await page.getByRole("tab", { name: "Aksiyalar" }).click();
      await page.getByRole("heading", { name: "Telegram orqali reklama" }).waitFor();
      await page.getByLabel("Xabar matni").fill("Test aksiya");
      await page.getByLabel("Ilova fayli").setInputFiles({ name: "offer.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.5\nlocal test") });
      await page.getByRole("button", { name: "Yuborish", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByText("Madina QA").waitFor();
      await dialog.getByRole("combobox", { name: "Saralash" }).click();
      await page.getByRole("option", { name: "Ism bo‘yicha" }).click();
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.sort, "name");
      await dialog.getByRole("combobox", { name: "Profil" }).click();
      await page.getByRole("option", { name: "Ro‘yxatdan o‘tgan" }).click();
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.profile, "linked");
      await dialog.getByRole("searchbox", { name: "Qidiruv" }).fill("Madina");
      await dialog.getByText("Aziza QA").waitFor({ state: "hidden" });
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.q, "Madina");
      await dialog.getByRole("button", { name: /Barchasiga yuborish/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText(/filtrlar bu tanlovga/).waitFor();
      assert.deepEqual(selection, { mode: "ALL" });
      assert.equal(delivered, 0, "All recipients only previews");
      await dialog.getByRole("button", { name: "Ro‘yxatga qaytish" }).click();
      dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByRole("checkbox", { name: /Madina QA/ }).check();
      await dialog.getByRole("button", { name: /Tanlanganlarga/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText("Ilova: offer.pdf").waitFor();
      assert.deepEqual(selection, { mode: "SELECTED", ids: ["qaAudienceAlpha"] });
      assert.equal(delivered, 0, "Selection only previews");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await dialog.getByRole("button", { name: /Tasdiqlash va yuborish/ }).click();
      await page.getByText(/navbatga qo‘yildi/).waitFor();
      await page.getByText(/Navbatda: 1/).waitFor();
      assert.equal(delivered, 1);
      console.log(width + "px: draft/file, search/sort/filter, both previews, one final send and history passed.");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
