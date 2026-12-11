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
      } else if (url.pathname === "/api/v1/orders") {
        data = [{
          id: "qa-order", orderNumber: "451", status: "SERVED", paymentStatus: "PENDING",
          total: "24000", source: "POS", type: "DINE_IN",
          items: [{ id: "qa-line", productName: "Lavash", quantity: "1", totalPrice: "24000" }],
          payments: [],
        }];
      } else if (url.pathname.endsWith("/pos/catalog")) {
        data = {
          branchId: "qa-branch",
          categories: [{ id: "qa-category", name: "Lavashlar" }],
          products: [{ id: "qa-product", categoryId: "qa-category", name: "Lavash", sellingPrice: "100000", variants: [], modifiers: [] }],
          paymentMethods: [{ code: "CASH", name: "Cash", active: true }, { code: "CARD", name: "Card", active: true }],
          tables: [],
        };
      } else if (url.pathname.endsWith("/kitchen/orders")) {
        data = { items: [] };
      } else if (url.pathname.endsWith("/pos/orders") && route.request().method() === "POST") {
        submitted = route.request().postDataJSON();
        data = { order: { orderNumber: "452" }, payment: { change: "0" } };
      } else if (url.pathname.endsWith("/payments/process")) {
        submitted = route.request().postDataJSON();
        data = { order: { receipts: [] } };
      }
      await route.fulfill({ json: { success: true, data } });
    });
    await page.goto(new URL("/pos/payment", base).href);
    await page.getByRole("button", { name: /Tasdiqlashga o.tish/ }).waitFor({ timeout: 8000 }).catch(async (error) => { throw new Error(await page.locator("body").innerText(), { cause: error }); });
    const method = page.getByRole("combobox", { name: "To'lov usuli 1", exact: true });
    await method.click();
    await page.getByRole("option", { name: width === 390 ? "Qisman naqd" : "Karta", exact: true }).click();
    if (width === 390) {
      const amount = page.getByLabel("Naqd qismi", { exact: true });
      await amount.fill("24000");
      assert.equal(await page.getByRole("button", { name: /Tasdiqlashga o.tish/ }).isEnabled(), false);
      await amount.fill("9000");
      await page.getByRole("status").filter({ hasText: "Karta qismi" }).getByText(/15.000/).waitFor();
    }
    await page.getByRole("button", { name: /Tasdiqlashga o.tish/ }).click();
    const dialog = page.getByRole("dialog", { name: "To'lovni tasdiqlaysizmi?" });
    await dialog.getByText("Karta", { exact: true }).waitFor();
    assert.equal(await dialog.getByText("Mijoz uzatgan naqd", { exact: true }).count(), width === 390 ? 1 : 0);
    assert.equal(submitted, undefined);
    const submit = dialog.getByRole("button", { name: /tasdiqlash|qabul qilish/i });
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/payments/process")),
      submit.click(),
    ]);
    assert.ok(submitted);
    assert.equal(submitted.shiftId, "qa-shift");
    assert.deepEqual(submitted.payments, width === 390
      ? [{ paymentMethodCode: "CASH", amount: 9000 }, { paymentMethodCode: "CARD", amount: 15000 }]
      : [{ paymentMethodCode: "CARD", amount: 24000 }]);

    if (width === 1440) {
      submitted = undefined;
      await page.goto(new URL("/pos", base).href);
      await page.getByRole("button", { name: /^Lavash, .*qo.shish/ }).click();
      await page.getByRole("button", { name: /To.lovga o.tish/ }).click();
      const checkout = page.getByRole("dialog", { name: "Zal buyurtmasi" });
      await checkout.getByRole("combobox", { name: "To'lov turi" }).click();
      await page.getByRole("option", { name: "Qisman naqd", exact: true }).click();
      await checkout.getByLabel("Naqd qismi", { exact: true }).fill("40000");
      await checkout.getByRole("status").filter({ hasText: "Karta qismi" }).getByText(/60.000/).waitFor();
      await Promise.all([
        page.waitForResponse((response) => response.url().endsWith("/pos/orders") && response.request().method() === "POST"),
        checkout.getByRole("button", { name: /To.lov va buyurtmani tasdiqlash/ }).click(),
      ]);
      assert.equal(submitted.cashReceived, 40000);
      assert.deepEqual(submitted.payments, [
        { paymentMethodCode: "CASH", amount: 40000 },
        { paymentMethodCode: "CARD", amount: 60000 },
      ]);
    }
    await page.close();
    console.log(width + "px: Card and partial cash tenders verified through mock POS payment paths.");
  }
} finally {
  await browser.close();
}
