/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.CUSTOMER_WEB_QA_URL ?? "http://localhost:3946").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const [width, locale, button, banner, missing] of [
    [320, "uz", "Mos setni tekshirish", "Savat narxlari yangilandi.", []],
    [330, "uz", "Mos setni tekshirish", "Savat narxlari yangilandi.", ["any"]],
    [360, "ru", "Проверить наборы", "Цены в корзине обновились.", ["timeout"]],
    [390, "ru", "Проверить наборы", "Цены в корзине обновились.", ["any", "timeout"]],
    [430, "uz", "Mos setni tekshirish", "Savat narxlari yangilandi.", []],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 780 }, serviceWorkers: "block" });
    await context.addInitScript((missing) => {
      for (const key of missing) delete AbortSignal[key];
      localStorage.setItem("mazetto.customer.cart", JSON.stringify(["A", "B"].map(productId => ({
        key: productId, productId, productName: "Fixture " + productId, unitPrice: "117000", quantity: 1, modifiers: [],
      }))));
      localStorage.setItem("mazetto.customer.fulfillment.guest", JSON.stringify({ confirmed: true, selection: {
        type: "DELIVERY", branchId: "fixture", branchName: "Fixture branch", branchAddress: "",
        location: { source:"map", latitude:41.22, longitude:69.21, address:"Fixture street", house:"10", apartment:"", entrance:"", floor:"", landmark:"" },
      } }));
    }, missing);
    const customer = { id: "qa-cart", name: "Fixture", phone: "+998000000000" };
    let compared = 0;
    let releaseComparison;
    const slowComparison = new Promise(resolve => { releaseComparison = resolve; });
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const p=url.pathname;
      if (!p.includes("/api/v1/")) return route.continue();
      let data = [];
      if (p.endsWith("/customer/auth/refresh")) data = { customer, tokens: { accessToken:"fixture", tokenType:"Bearer" } };
      if (p.endsWith("/customer/profile")) data = customer;
      if (p.endsWith("/customer/checkout/quote")) {
        const request = route.request().postDataJSON();
        if (request?.compareSet) {
          compared++;
          if (width === 430) await slowComparison;
          data = { subtotal:"239000", deliveryFee:"10000", total:"249000",
            ...(width === 330 ? { setComparison:null, setComparisonStatus:"VARIANT_SELECTION_REQUIRED" } :
              { setComparison:{productId:"set",name:"Fixture Set",subtotal:"226000",savings:"13000"} }) };
        } else data = request?.items?.some(item => item.quantity > 1)
          ? { subtotal:"351000", deliveryFee:"10000", total:"361000" }
          : { subtotal:"234000", deliveryFee:"10000", total:"244000" };
      }
      if (p.endsWith("/customer/catalog")) data={categories:[],products:[]};
      try { return await route.fulfill({json:{success:true,data}}); }
      catch (error) { if (width !== 430) throw error; }
    });
    const page=await context.newPage();
    await page.goto(origin+(locale==="ru"?"/ru/cart":"/cart"),{waitUntil:"domcontentloaded"});
    await page.getByText(/244[\s\u00a0\u202f]000/).first().waitFor({timeout:45000});
    // Use the section-specific button so another control cannot satisfy this test.
    await page.getByRole("button",{name:button,exact:true}).click();
    if(width===430) {
      const checkout = page.locator(".mf-order-action").getByRole("button");
      await checkout.waitFor();
      assert.equal(await checkout.isDisabled(),true);
      try {
        await page.getByRole("button",{name:"Fixture A: miqdorni oshirish",exact:true}).click();
        await page.getByText(/361[\s\u00a0\u202f]000/).first().waitFor();
      } finally { releaseComparison(); }
      assert.equal(await page.getByText(/Fixture Set.*13[\s\u00a0\u202f]000/).count(),0);
      assert.equal(await page.getByText(/249[\s\u00a0\u202f]000/).count(),0);
      assert.equal(compared,1);
      await context.close();
      console.log("obsolete comparison ignored after a quantity change");
      continue;
    }
    await page.getByText(banner,{exact:true}).waitFor();
    await page.getByText(/249[\s\u00a0\u202f]000/).first().waitFor();
    const offer = page.getByText(/Fixture Set.*13[\s\u00a0\u202f]000/);
    if(width===330) {
      await page.getByText(/hajmi yoki variantini qayta tanlang/).waitFor();
      assert.equal(await offer.count(),0);
    } else await offer.waitFor();
    assert.equal(await page.getByText(/244[\s\u00a0\u202f]000/).count(),0);
    assert.equal(compared,1);
    await context.close();
    console.log(locale,width,{missing},"fresh fee/total and savings share the comparison quote");
  }
} finally { await browser.close(); }
