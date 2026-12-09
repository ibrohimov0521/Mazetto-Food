/* global localStorage, document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3478");
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const user = { id: "qa-manager", branchId: "qa-branch", employeeId: "qa-manager-employee",
  roles: ["BRANCH_MANAGER"], permissions: ["ADMIN_ACCESS", "SHIFT_VIEW_OWN", "SHIFT_VIEW_BRANCH", "CASH_HANDOVER_FORCE"] };
const reason = "Kassadagi naqdni qayta sanang.";
const stamp = "2026-12-09T09:00:00Z";
try {
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width === 390, hasTouch: width === 390 });
    try {
      await context.addInitScript((actor) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: actor, tokens: { accessToken: "qa-local", tokenType: "Bearer" },
      })), user);
      const history = [];
      const posts = [];
      await context.route("**/api/v1/**", (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const path = url.pathname.replace(/^\/api\/v1/, "");
        let data = [];
        if (path === "/shifts/handover-variances") {
          assert.equal(url.searchParams.get("branchId"), "qa-branch");
          data = [{ id: "qa-evidence", fromShiftNumber: 15, toShiftNumber: 20, status: "PENDING",
            declaredAmount: "2000.25", countedAmount: "2000.24", varianceAmount: "-0.01",
            canReview: history.length < 2, createdAt: stamp, history }];
        } else if (req.method() === "POST" && path === "/shifts/handover-variances/qa-evidence/review") {
          const body = req.postDataJSON();
          posts.push(body);
          history.push({ ...body, createdAt: stamp });
          data = { id: "qa-review-" + history.length, decision: body.decision };
        } else if (path === "/shifts") {
          data = [];
        } else if (req.method() !== "GET" && path !== "/devices/heartbeat") {
          assert.fail("Unexpected mutation: " + path);
        }
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/admin/shifts", base).href, { waitUntil: "domcontentloaded" });
      await page.getByText("Naqd topshiruv tafovutlari").waitFor();
      await page.getByText("Kamomad", { exact: true }).waitFor();
      await page.getByText(/0[,.]01 so'm/).waitFor();
      const recount = page.getByRole("button", { name: "Qayta sanashni so'rash" });
      await recount.click();
      const dialog = page.getByRole("dialog");
      const save = dialog.getByRole("button", { name: "Qarorni saqlash" });
      assert.equal(await save.isEnabled(), false);
      await dialog.getByRole("textbox").fill(reason);
      await save.click();
      await page.getByText(reason, { exact: false }).waitFor();
      assert.deepEqual(posts[0], { decision: "REQUEST_RECOUNT", reason, branchId: "qa-branch" });
      assert.equal(await recount.count(), 0);
      const reviewed = page.getByRole("button", { name: "Tekshirildi deb belgilash" });
      await reviewed.click();
      await dialog.getByRole("textbox").fill("Sanoq nazorat qilindi.");
      await save.click();
      await page.getByText("Sanoq nazorat qilindi.", { exact: false }).waitFor();
      assert.equal(posts[1].decision, "REVIEWED");
      assert.equal(await reviewed.count(), 0);
      await page.getByText("Topshiruv kutilmoqda", { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      console.log(width + "px: independent review UI, decisions and pending state passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
