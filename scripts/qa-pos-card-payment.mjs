import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3001");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname), "Use a local preview only");
const browser = await chromium.launch({ channel: process.env.QA_BROWSER_CHANNEL });
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    let submitted;
    await page.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa", branchId: "qa-branch", employeeId: "qa-employee", email: "qa@local.preview", roles: ["SUPER_ADMIN"], permissions: ["*"] },
        tokens: { accessToken: "qa", refreshToken: "qa", tokenType: "Bearer" },
      }));
    });
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();
      let data = [];
      if (url.pathname.endsWith("/cash-register/shift")) {
        data = { id: "qa-shift", status: "OPEN", shiftNumber: 1 };
      } else if (url.pathname.endsWith("/payments/methods")) {
        data = [{ code: "CASH", name: "Cash" }, { code: "CARD", name: "Card" }];
      } else if (url.pathname.endsWith("/orders")) {
        data = [{
          id: "qa-order", orderNumber: "451", status: "SERVED", paymentStatus: "PENDING",
          total: "24000", source: "POS", type: "DINE_IN",
          items: [{ id: "qa-line", productName: "Lavash", quantity: "1", totalPrice: "24000" }],
          payments: [],
        }];
      } else if (url.pathname.endsWith("/payments/process")) {
        submitted = route.request().postDataJSON();
        data = { order: { receipts: [] } };
      }
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(new URL("/pos/payment", base).href);
    await page.getByRole("button", { name: "Tasdiqlashga o`tish", exact: true }).waitFor({ timeout: 8000 }).catch(async (error) => { throw new Error(await page.locator("body").innerText(), { cause: error }); });
    const method = page.getByRole("combobox", { name: "To'lov usuli 1", exact: true });
    await method.click();
    await page.getByRole("option", { name: "Karta", exact: true }).click();
    await page.getByRole("button", { name: "Tasdiqlashga o`tish", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "To'lovni tasdiqlaysizmi?" });
    await dialog.getByText("Karta", { exact: true }).waitFor();
    assert.equal(await dialog.getByText("Mijoz uzatgan naqd", { exact: true }).count(), 0);
    assert.equal(submitted, undefined);
    const submit = dialog.getByRole("button", { name: /tasdiqlash|qabul qilish/i });
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/payments/process")),
      submit.click(),
    ]);
    assert.ok(submitted);
    assert.equal(submitted.shiftId, "qa-shift");
    assert.deepEqual(submitted.payments, [{ paymentMethodCode: "CARD", amount: 24000 }]);
    await page.close();
    console.log(width + "px: Karta selected, no cash received or change, correct tender and shift submitted to mock API.");
  }
} finally {
  await browser.close();
}
