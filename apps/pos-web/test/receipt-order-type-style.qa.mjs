/* global localStorage, getComputedStyle */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3918");
assert.ok(["127.0.0.1", "localhost"].includes(origin.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const samples = [
  ["hall", "Zal", "Zal", true],
  ["localized-hall", "Zalda", "Zalda", true],
  ["raw-hall", "DINE_IN", "Zal", true],
  ["takeaway", "PICKUP", "Olib ketish", true],
  ["delivery", "Yetkazib berish", "Yetkazib berish", false],
];
try {
  const context = await browser.newContext({
    viewport: { width: 360, height: 820 },
  });
  await context.addInitScript(() =>
    localStorage.setItem(
      "mazetto.auth.session",
      JSON.stringify({
        user: {
          id: "cashier-qa",
          branchId: "qa",
          employeeId: "qa",
          roles: ["CASHIER"],
          permissions: ["POS_USE", "RECEIPT_VIEW"],
        },
        tokens: { accessToken: "synthetic", tokenType: "Bearer" },
      }),
    ),
  );
  await context.route("**/api/v1/**", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== "GET")
      return route.fulfill({ status: 405 });
    const sample = samples.find(([id]) =>
      url.pathname.endsWith("/receipts/" + id),
    );
    const orderNumber = "QA-11";
    return route.fulfill({
      json: {
        success: true,
        data: sample
          ? {
              id: sample[0],
              orderId: "order",
              documentType: "RECEIPT",
              receiptNumber: "TEST",
              printed: false,
              total: "10000",
              createdAt: "2026-12-11T12:00:00Z",
              order: { orderNumber, items: [], payments: [] },
              branch: { name: "Sinov" },
              content: {
                orderType: sample[1],
                orderNumber,
                items: [
                  { name: "Flash", variant: "Standart", quantity: "1", total: "1000" },
                  { name: "Chili", variantName: "Asosiy", quantity: "1", total: "1000" },
                  { name: "Lavash", variant: "Katta", quantity: "1", total: "8000" },
                ],
                payments: [],
                total: "10000",
              },
            }
          : [],
      },
    });
  });
  const page = await context.newPage();
  for (const [id, , label, emphasize] of samples) {
    await page.goto(new URL("/pos/receipt/" + id, origin).href);
    const orderType = page.getByText(label, { exact: true });
    await orderType.waitFor();
    for (const media of ["screen", "print"]) {
      await page.emulateMedia({ media });
      assert.equal(await page.getByText(/--- Flash$/).count(), 1);
      assert.equal(await page.getByText(/--- Chili$/).count(), 1);
      assert.equal(await page.getByText(/--- Lavash \(Katta\)$/).count(), 1);
      assert.equal(await page.getByText(/\((Standart|Asosiy)\)/).count(), 0);
      const styles = await orderType.evaluate((element) => ({
        size: parseFloat(getComputedStyle(element).fontSize),
        base: parseFloat(getComputedStyle(element.parentElement).fontSize),
        weight: getComputedStyle(element).fontWeight,
      }));
      assert.equal(
        styles.size - styles.base,
        emphasize ? 5 : 0,
        id + " " + media,
      );
      if (emphasize) assert.equal(styles.weight, "700", id + " " + media);
    }
    await page.emulateMedia({ media: "screen" });
  }
  console.log(
    "Receipt preview: hall/takeaway +5px bold parity on screen and in print CSS; delivery unchanged.",
  );
} finally {
  await browser.close();
}
