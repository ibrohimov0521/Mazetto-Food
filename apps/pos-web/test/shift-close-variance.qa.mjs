/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3468");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const actor = { id: "qa-staff", branchId: "qa-branch", employeeId: "qa-employee",
  roles: ["CASHIER"], permissions: ["SHIFT_VIEW_OWN", "SHIFT_CLOSE", "POS_USE"] };
const shift = { id: "qa-shift", shiftNumber: 1, status: "OPEN",
  openedAt: "2026-12-08T10:00:00Z", openingBalance: "5000", currentBalance: "5000",
  branch: { id: actor.branchId, name: "QA" }, employee: { id: actor.employeeId, firstName: "QA" } };

try {
  for (const width of [390, 1440]) for (const counted of [5000, 4800, 5150]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width < 500, hasTouch: width < 500 });
    try {
      await context.addInitScript((user) => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user, tokens: { accessToken: "qa-staff", tokenType: "Bearer" },
      })), actor);
      let submissions = 0;
      let body;
      let intentKey;
      await context.route("**/api/v1/**", async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, "");
        if (request.method() === "POST" && path === "/cash-register/shift/qa-shift/close") {
          submissions++;
          body = request.postDataJSON();
          intentKey = request.headers()["idempotency-key"];
          return route.fulfill({ json: { success: true, data: {
            ...shift, status: "CLOSED", closedAt: "2026-12-08T11:00:00Z", closingBalance: String(counted),
            expectedCash: "5000", cashDifference: String(counted - 5000),
          } } });
        }
        if (request.method() !== "GET") return route.fulfill({ status: 405 });
        return route.fulfill({ json: { success: true, data: path === "/cash-register/shift" ? shift : [] } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/shift", base).href, { waitUntil: "domcontentloaded" });
      await page.getByLabel("Haqiqiy naqd summa").fill(String(counted));
      await page.getByRole("button", { name: "Smenani yopish", exact: true }).click();
      const dialog = page.getByRole("dialog");
      const note = dialog.getByRole("textbox", { name: /Kamomad sababi|Ortiqcha naqd sababi/ });
      const submit = dialog.getByRole("button", { name: "Yakunlash", exact: true });
      if (counted === 5000) assert.equal(await note.count(), 0);
      else {
        await note.waitFor();
        assert.equal(await submit.isEnabled(), false);
        await note.fill("  Qayta sanaldi  ");
      }
      await submit.click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(submissions, 1);
      assert.ok(intentKey);
      assert.deepEqual(body, { closingBalance: counted, ...(counted !== 5000 ? { varianceNote: "Qayta sanaldi" } : {}) });
      console.log(width + "px, counted " + counted + ": passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
