/* global window, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3941").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const path = "/homepage/telegram-campaigns";
const rows = [
  { id: "qaAudienceAlpha", name: "Madina QA", eligible: true, username: "madina_qa", phone: "+998900000001", linked: true, lastSeenAt: "2026-12-14T10:00:00Z" },
  { id: "qaAudienceBravo", name: "Aziza QA", eligible: false, linked: true, lastSeenAt: "2026-12-14T09:00:00Z" },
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
        const scoped = rows.filter(row =>
          row.name.toLowerCase().includes((listed.q ?? "").toLowerCase()),
        );
        if (listed.sort === "name") scoped.sort((a, b) => a.name.localeCompare(b.name));
        return send({ rows: scoped, eligibleTotal: 1, eligibleCount: scoped.filter(row => row.eligible).length, total: scoped.length, size: 40, page: 1 });
      }
      if (key === path + "/preview") {
        selection = req.postDataJSON();
        return send({ digest: "d".repeat(64), count: selection.mode === "SELECTED" ? selection.ids.length : 1 });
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
      const attach = page.getByRole("button", { name: "Fayl biriktirish" });
      const offer = { name: "offer.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.5\nlocal test") };
      async function pick(file) {
        const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
        await chooser.setFiles(file);
      }
      assert.equal(await attach.locator("svg").count(), 1);
      assert.equal(await page.getByLabel("Ilova fayli").isVisible(), false);
      await pick(offer);
      await page.getByRole("status").getByText("offer.pdf").waitFor();
      await page.getByRole("button", { name: "Faylni olib tashlash" }).click();
      await page.getByRole("status").getByText("offer.pdf").waitFor({ state: "hidden" });
      await pick(offer);
      await page.getByRole("status").getByText("offer.pdf").waitFor();
      await page.getByRole("button", { name: "Yuborish", exact: true }).click();
      let dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      assert.equal(await dialog.getByText(/obunachi|rozilik|ruxsat/i).count(), 0);
      await dialog.getByRole("button", { name: "Bot auditoriyasi" }).click();
      await page.getByRole("dialog", { name: "Xabarni tasdiqlash" }).getByText(/1 ta.*qabul qiluvchiga/).waitFor();
      await page.getByRole("button", { name: /Ro.yxatga qaytish/ }).click();
      assert.deepEqual(selection, { mode: "ALL" });
      await dialog.getByRole("button", { name: "Foydalanuvchilarni tanlash" }).click();
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.scope, "registered");
      assert.ok(await dialog.getByRole("checkbox", { name: /Aziza QA/ }).isDisabled());
      await dialog.getByText(/@madina_qa.*998900000001/).waitFor();
      await dialog.getByRole("combobox", { name: "Saralash" }).click();
      await page.getByRole("option", { name: /Ism bo.yicha/ }).click();
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.sort, "name");
      await dialog.getByRole("combobox", { name: "Profil" }).click();
      await page.getByRole("option", { name: /Ro.yxatdan o.tgan/ }).click();
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.profile, "linked");
      assert.equal(await dialog.getByRole("combobox").count(), 2);
      assert.equal(await dialog.getByText(/obunachi|rozilik|ruxsat/i).count(), 0);
      assert.equal(listed.consent, undefined);
      await dialog.getByRole("searchbox", { name: "Qidiruv" }).fill("Aziza");
      await dialog.getByText("Aziza QA").waitFor();
      assert.ok(await dialog.getByRole("button", { name: /Filtr bo.yicha yuborish/ }).isDisabled());
      await dialog.getByRole("searchbox", { name: "Qidiruv" }).fill("Madina");
      await dialog.getByText("Aziza QA").waitFor({ state: "hidden" });
      await dialog.getByText("Madina QA").waitFor();
      assert.equal(listed.q, "Madina");
      await dialog.getByRole("button", { name: /Filtr bo.yicha yuborish/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText(/filtrga mos qabul qiluvchiga/).waitFor();
      assert.deepEqual(selection, { mode: "FILTERED", q: "Madina", profile: "linked" });
      assert.equal(delivered, 0, "All recipients only previews");
      await dialog.getByRole("button", { name: /Ro.yxatga qaytish/ }).click();
      dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByRole("checkbox", { name: /Madina QA/ }).check();
      await dialog.getByRole("button", { name: /Tanlanganlarga/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText("Ilova: offer.pdf").waitFor();
      assert.deepEqual(selection, { mode: "SELECTED", ids: ["qaAudienceAlpha"] });
      assert.equal(delivered, 0, "Selection only previews");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await dialog.getByRole("button", { name: /Tasdiqlash va yuborish/ }).click();
      await page.getByText(/navbatga qo.yildi/).waitFor();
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
