/* global localStorage */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3163");
assert.ok(["localhost", "127.0.0.1"].includes(base.hostname), "Use a local QA instance");
assert.ok(process.env.MAZETTO_ANDROID_PREVIEW_APK_PATH, "Use the approved local APK file");
const artifact = await readFile(process.env.MAZETTO_ANDROID_PREVIEW_APK_PATH);
const sha = "831993de133899c950357d964eaf34b318b22d293822075ff89c8bca81e8609d";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
assert.equal(digest(artifact), sha);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
try {
  for (const screen of [{ width: 360, allow: true, mobile: true }, { width: 390, allow: true }, { width: 1280, allow: false }, { width: 390, allow: true, mobile: true, wrapper: true }]) {
    const context = await browser.newContext({
      viewport: { width: screen.width, height: 780 },
      acceptDownloads: true,
      ...(screen.mobile ? {
        isMobile: true, hasTouch: true,
        userAgent: `Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36${screen.wrapper ? " MazettoStaffAndroid/0.1.0" : ""}`,
      } : {}),
    });
    try {
      let apkRequests = 0;
      await context.addInitScript((collapsed) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: {
            id: "qa-admin", employeeId: "qa-staff", branchId: "qa-branch",
            roles: ["ADMIN"], permissions: ["ADMIN_ACCESS", "ORDER_VIEW"],
          },
          tokens: { accessToken: "qa-download-token", tokenType: "Bearer" },
        }));
        if (collapsed) localStorage.setItem("mazetto.admin.sidebar.collapsed", "1");
      }, screen.width > 1024);
      await context.route("**/api/v1/**", async (route) => {
        const path = new URL(route.request().url());
        if (path.pathname === "/api/v1/staff-apps/android/preview.apk") {
          apkRequests++;
          assert.equal(route.request().headers().authorization, "Bearer qa-download-token");
          assert.equal(path.search, "", "Never put access token in the URL");
          if (!screen.allow) return route.fulfill({ status: 403, json: { success: false } });
          return route.fulfill({
            status: 200,
            headers: { "cache-control": "private, no-store" },
            contentType: "application/vnd.android.package-archive",
            body: artifact,
          });
        }
        return route.fulfill({ json: { success: true, data: [] } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/admin/orders", base).href, { waitUntil: "domcontentloaded" });
      // The permissioned row is rendered only after auth hydration completes.
      await page.locator(screen.wrapper ? "#admin-sidebar p" : "#admin-sidebar section").waitFor({ state: "attached" });
      if (screen.width < 1024) {
        await page.getByRole("button", { name: "Menyuni ochish" }).click();
        await page.locator("#admin-sidebar[role=dialog]").waitFor();
      } else await page.getByRole("button", { name: "Menyuni kengaytirish" }).waitFor();
      const windows = page.getByRole("link", { name: "MAZETTO Desktop ilovasini yuklab olish" });
      if (screen.wrapper) {
        await page.getByText(/APK yuklash uchun admin panelini Chrome/).waitFor();
        assert.equal(await windows.count(), 0);
        assert.equal(await page.getByRole("button", { name: /Android sinov APK/ }).count(), 0);
        assert.equal(apkRequests, 0);
        console.log("Android wrapper: no incompatible browser APK or Windows download.");
        continue;
      }
      if (screen.allow) {
        assert.equal(await windows.count(), 0, "Mobile web must not render a Windows download");
        assert.equal(await page.locator('a[href$=".exe"]').count(), 0);
      } else {
        await windows.waitFor();
        assert.match(await windows.getAttribute("href"), /MAZETTO-Desktop-latest-x64\.exe$/);
      }
      const android = page.getByRole("button", { name: /Mazetto Staff Android sinov APK/ });
      await android.waitFor();
      if (screen.allow) {
        let browserDownloads = 0;
        page.on("download", () => browserDownloads++);
        await android.click();
        const save = page.getByRole("link", { name: "Tayyor APK faylini saqlash" });
        await save.waitFor();
        assert.equal(browserDownloads, 0, "Never start an automatic mobile download after fetch");
        assert.match(await save.getAttribute("href"), /^blob:/);
        const download = page.waitForEvent("download");
        await save.click();
        const file = await download;
        assert.equal(apkRequests, 1);
        assert.equal(file.suggestedFilename(), "Mazetto-Staff-preview.apk");
        assert.equal(digest(await readFile(await file.path())), sha);
      } else {
        // Keyboard accessible in compact mode; Next's dev indicator can
        // intercept pointer events over the bottom-left compact sidebar.
        await android.press("Enter");
        const alert = page.getByRole("alert").filter({ hasText: "APK olish uchun admin ruxsati kerak." });
        await alert.waitFor();
      }
      console.log(`Admin platform downloads at ${screen.width} px; APK ${screen.allow ? "download and checksum" : "access-denied feedback"} verified.`);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
