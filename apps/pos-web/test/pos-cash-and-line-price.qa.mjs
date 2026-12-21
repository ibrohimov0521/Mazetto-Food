/* global localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3483");
assert.equal(base.hostname, "127.0.0.1");
const chrome = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const branch = { id: "qa-branch", name: "QA" };
const product = { id: "lavash", categoryId: "qa", name: "Sinov Lavash", sellingPrice: "20000", isCombo: false, variants: [], modifiers: [] };
const actor = { id: "qa-cashier", branchId: branch.id, employeeId: "qa-employee", roles: ["CASHIER"], permissions: ["SHIFT_VIEW_OWN", "POS_USE"] };

try {
  for (const scenario of [
    { name: "Web", width: 1280 },
    { name: "Mobile", width: 390, mobile: true },
    { name: "Windows", width: 900, desktop: true },
  ]) {
    const context = await chrome.newContext({
      viewport: { width: scenario.width, height: 820 },
      isMobile: Boolean(scenario.mobile),
      hasTouch: Boolean(scenario.mobile),
      ...(scenario.desktop ? { userAgent: "Mozilla/5.0 MAZETTO-Desktop/0.2.0" } : {}),
    });
    try {
      await context.addInitScript(({ actor, desktop }) => {
        localStorage.setItem("mazetto.auth.session", JSON.stringify({
          user: actor, tokens: { accessToken: "qa-fixture", tokenType: "Bearer" },
        }));
        if (desktop) window.mazettoDesktop = { display: { getStatus: async () => ({ value: "auto", options: ["auto", 100] }) } };
      }, { actor, desktop: scenario.desktop === true });
      let submitted;
      await context.route("**/api/v1/**", (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith("/pos/orders") && route.request().method() === "POST") {
          submitted = route.request().postDataJSON();
          return route.fulfill({ json: { success: true, data: {
            order: { orderNumber: "QA1", total: "45000", receipts: [] }, payment: { cashReceived: "50000", change: "5000" },
          } } });
        }
        const data = pathname.endsWith("/cash-register/shift") ? {
          id: "qa-shift", status: "OPEN", shiftNumber: 1, openingBalance: "0", branch,
        } : pathname.endsWith("/pos/catalog") ? {
          branchId: branch.id, categories: [{ id: "qa", name: "Sinov" }], products: [product],
          paymentMethods: [{ code: "CASH", name: "Naqd", active: true }],
        } : [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/pos", base).href);
      const add = () => page.getByRole("button", { name: /Sinov Lavash, .*qo'shish|Sinov Lavashni bittaga ko‘paytirish/i }).first().click();
      const cart = page.getByRole("complementary", { name: "Joriy buyurtma" });
      const toCart = async () => { if (scenario.mobile) await page.getByRole("button", { name: /^Buyurtma/ }).first().click(); };
      const toMenu = async () => { if (scenario.mobile) await page.getByRole("button", { name: /^Menyu$/, exact: true }).click(); };
      const pay = () => page.getByRole("button", { name: /To'lovga o'tish/ }).filter({ visible: true }).first().click();
      const received = page.getByRole("textbox", { name: "Qabul qilingan naqd pul" });
      await add();
      await toCart();
      await pay();
      assert.equal(await received.inputValue(), "20000");
      const methods=page.getByRole("group",{name:"To‘lov turi",exact:true});
      const cashMethod=methods.getByRole("button",{name:"Naqd",exact:true});
      await cashMethod.waitFor();
      assert.equal(await cashMethod.getAttribute("aria-pressed"),"true");
      assert.equal(await cashMethod.locator("svg").count(),1,"Selected method visibly uses a check");
      for(const method of await methods.getByRole("button").all()){
        const size=await method.boundingBox();
        assert.ok(size.width>=44 && size.height>=44,"Payment methods have 44px touch targets");
      }
      const submitButton=page.getByRole("button",{name:/To'lov va buyurtmani tasdiqlash/});
      const submitSize=await submitButton.evaluate(node=>({
        min:window.getComputedStyle(node).minBlockSize,
        height:node.getBoundingClientRect().height,
        marker:node.getAttribute("data-mz-critical-action"),
      }));
      assert.ok(submitSize.height>=51.9,scenario.name+" financial confirmation is at least 52px: "+JSON.stringify(submitSize));
      await received.fill("22000");
      await page.getByRole("dialog").getByRole("button", { name: "Yopish" }).click();
      await pay();
      assert.equal(await received.inputValue(), "22000", "Unchanged cart retains the manually counted cash");
      await page.getByRole("dialog").getByRole("button", { name: "Yopish" }).click();
      await toMenu();
      await add();
      await toCart();
      await pay();
      assert.equal(await received.inputValue(), "40000", "Cash defaults to the changed order total after closing and reopening");
      await page.getByRole("dialog").getByRole("button", { name: "Yopish" }).click();
      await cart.getByRole("button", { name: /Sinov Lavash: narxni/ }).click();
      const price = page.getByRole("textbox", { name: /1 dona narxi/ });
      assert.equal(await price.inputValue(), "20000");
      await price.fill("12500");
      await page.getByRole("button", { name: "Narxni saqlash" }).click();
      await toMenu();
      await add();
      await toCart();
      assert.equal(await cart.getByRole("button", { name: /Sinov Lavash: narxni/ }).count(), 2);
      await pay();
      assert.equal(await received.inputValue(), "45000", "Two overridden-price units and one catalog-price unit");
      await received.fill("50000");
      await page.getByRole("button", { name: /To'lov va buyurtmani tasdiqlash/ }).click();
      await page.getByRole("heading", { name: "Buyurtma qabul qilindi" }).waitFor();
      assert.equal(submitted.cashReceived, 50000);
      assert.equal(submitted.payments[0].amount, 45000);
      assert.equal(submitted.items[0].unitPriceOverride, 12500);
      assert.equal(submitted.items[0].quantity, 2);
      assert.equal(submitted.items[1].unitPriceOverride, undefined);
      assert.equal(submitted.items[1].quantity, 1);
      console.log(scenario.name + ": reopened cash, manual price, catalog price isolation and submitted payment passed");
    } finally {
      await context.close();
    }
  }
} finally {
  await chrome.close();
}
