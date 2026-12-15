/* global window, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3941").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const path = "/homepage/telegram-campaigns";
const rows = [
  { id: "qaAudienceAlpha", name: "Madina QA", linked: true, lastSeenAt: "2026-12-14T10:00:00Z", username: "madina_qa", phone: "+998900000001", eligible: true },
  { id: "qaAudienceBravo", name: "Aziza QA", linked: false, lastSeenAt: "2026-12-14T09:00:00Z", username: "aziza_qa", phone: null, eligible: false, ineligibilityReason: "MARKETING_DISABLED" },
  { id: "qaAudienceCharlie", name: "Bobur QA", linked: false, lastSeenAt: "2026-12-14T08:00:00Z", username: "bobur_qa", phone: null, eligible: true, ineligibilityReason: null },
];

try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: "block" });
    let delivered = 0;
    let selection;
    let listed;
    let queuePaused = false;
    let campaignCancelled = false;
    async function waitForFilter(key, value) {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (listed?.[key] === value) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(listed?.[key], value);
    }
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
        let scoped = rows.filter(row => row.name.toLowerCase().includes((listed.q ?? "").toLowerCase()));
        if (listed.profile === "linked") scoped = scoped.filter(row => row.linked);
        if (listed.profile === "unlinked") scoped = scoped.filter(row => !row.linked);
        if (listed.sort === "name") scoped.sort((a, b) => a.name.localeCompare(b.name));
        return send({ rows: scoped, eligibleTotal: 1, eligibleCount: scoped.filter(row => row.eligible).length, total: scoped.length, size: 40, page: 1 });
      }
      if (key === path + "/queue" && req.method() === "PATCH") {
        queuePaused = req.postDataJSON().paused;
        return send({ paused: queuePaused, changed: true, updatedAt: "2026-12-14T10:00:00Z" });
      }
      if (key === path + "/queue") {
        return send({ paused: queuePaused, cooldownUntil: null, updatedAt: null, pending: campaignCancelled ? 0 : delivered ? 1 : 0, processing: 0, sent: 0, failed: 0, skipped: 0, cancelled: campaignCancelled ? 1 : 0, uncertain: 0 });
      }
      if (key === path + "/local/cancel" && req.method() === "POST") {
        campaignCancelled = true;
        return send({ cancelled: true, alreadyCancelled: false, pendingCancelled: 1, inFlight: 0 });
      }
      if (key === path + "/preview") {
        selection = req.postDataJSON();
        const count = selection.mode === "SELECTED" ? selection.ids.length : selection.mode === "ALL" ? 2 : 1;
        return send({ digest: "d".repeat(64), count });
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
      if (key === path) return send(delivered ? [{ id: "local", createdAt: "2026-12-14T10:00:00Z", summary: "Test aksiya", fileName: "offer.pdf", cancelledAt: campaignCancelled ? "2026-12-14T10:01:00Z" : null, total: 1, sent: 0, pending: campaignCancelled ? 0 : 1, processing: 0, failed: 0, skipped: 0, cancelled: campaignCancelled ? 1 : 0, uncertain: 0 }] : []);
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
      await pick({ name: "offer.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(6 * 1024 * 1024) });
      await page.getByRole("status").getByText("offer.mp4").waitFor();
      await page.getByRole("button", { name: "Faylni olib tashlash" }).click();
      await pick({ name: "too-large.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(9 * 1024 * 1024) });
      await page.getByRole("alert").getByText(/8 MB gacha MP4/).waitFor();
      await pick(offer);
      await page.getByRole("status").getByText("offer.pdf").waitFor();
      await page.getByRole("button", { name: "Faylni olib tashlash" }).click();
      await page.getByRole("status").getByText("offer.pdf").waitFor({ state: "hidden" });
      await pick(offer);
      await page.getByRole("status").getByText("offer.pdf").waitFor();
      await page.getByRole("button", { name: "Qabul qiluvchilar", exact: true }).click();

      let dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByRole("button", { name: "Bot auditoriyasi" }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText(/2 ta.*qabul qiluvchiga/).waitFor();
      assert.deepEqual(selection, { mode: "ALL" });
      assert.equal(delivered, 0);
      await dialog.getByRole("button", { name: "Ro‘yxatga qaytish" }).click();

      dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByRole("button", { name: "Foydalanuvchilarni tanlash" }).click();
      await dialog.getByText("Madina QA").waitFor();
      await dialog.getByText("Aziza QA").waitFor();
      assert.equal(listed.scope, "registered");
      assert.ok(await dialog.getByRole("checkbox", { name: /Aziza QA/ }).isDisabled());
      await dialog.getByText("Reklama o‘chirilgan", { exact: true }).waitFor();
      assert.ok(await dialog.getByRole("checkbox", { name: /Bobur QA/ }).isEnabled());
      const boburRow = dialog.locator("li").filter({ hasText: "Bobur QA" });
      await boburRow.getByText(/Profil ulanmagan/).waitFor();
      const layout = await dialog.evaluate(element => {
        const area = element.getBoundingClientRect();
        const footer = element.querySelector("[data-keyboard-actions]").getBoundingClientRect();
        const filters = Array.from(element.querySelectorAll("label")).filter(label =>
          ["Profil", "Saralash"].includes(label.textContent.trim())).map(label => label.getBoundingClientRect().top);
        return { bottom: area.bottom, footerBottom: footer.bottom, viewport: window.innerHeight, filters };
      });
      assert.ok(layout.bottom <= layout.viewport + 1 && layout.footerBottom <= layout.viewport + 1);
      assert.equal(layout.filters.length, 2);
      assert.equal(layout.filters[0], layout.filters[1]);
      await dialog.getByRole("combobox", { name: "Saralash" }).click();
      await page.getByRole("option", { name: /Ism bo.yicha/ }).click();
      await waitForFilter("sort", "name");
      await dialog.getByRole("combobox", { name: "Profil" }).click();
      await page.getByRole("option", { name: "Ro‘yxatdan o‘tgan" }).click();
      await waitForFilter("profile", "linked");
      await dialog.getByRole("searchbox", { name: "Qidiruv" }).fill("Madina");
      await dialog.getByText("Madina QA").waitFor();
      await waitForFilter("q", "Madina");
      await dialog.getByRole("button", { name: /Filtr bo‘yicha yuborish/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      await dialog.getByText(/1 ta.*filtrga mos qabul qiluvchiga/).waitFor();
      assert.deepEqual(selection, { mode: "FILTERED", q: "Madina", profile: "linked" });
      await dialog.getByRole("button", { name: "Ro‘yxatga qaytish" }).click();

      dialog = page.getByRole("dialog", { name: "Qabul qiluvchilar" });
      await dialog.getByRole("checkbox", { name: /Madina QA/ }).check();
      await dialog.getByRole("button", { name: /Tanlanganlarga/ }).click();
      dialog = page.getByRole("dialog", { name: "Xabarni tasdiqlash" });
      assert.deepEqual(selection, { mode: "SELECTED", ids: ["qaAudienceAlpha"] });
      await dialog.getByText("Ilova: offer.pdf").waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      await dialog.getByRole("button", { name: /Tasdiqlash va yuborish/ }).click();
      await page.getByText(/navbatga qo‘yildi/).waitFor();
      await page.getByRole("region", { name: "Kampaniyalar tarixi" }).getByText("Navbatda: 1", { exact: true }).waitFor();
      assert.equal(delivered, 1);

      await page.getByRole("button", { name: "Navbatni pauza qilish" }).click();
      await page.getByText("Navbat pauzada").waitFor();
      await page.getByRole("button", { name: "Navbatni davom ettirish" }).click();
      await page.getByText("Navbat faol").waitFor();
      await page.getByRole("button", { name: "Kampaniyani bekor qilish" }).click();
      const cancelDialog = page.getByRole("dialog", { name: "Kampaniyani bekor qilish" });
      await cancelDialog.getByText(/1 ta navbatda/).waitFor();
      await cancelDialog.getByRole("button", { name: "Ha, kampaniyani bekor qilish" }).click();
      await page.getByText(/1 ta xabar navbatdan olindi/).waitFor();
      assert.equal(campaignCancelled, true);
      console.log(width + "px: registered audience, attachment, queue pause/resume, cancellation and history passed.");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
