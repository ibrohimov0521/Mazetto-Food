/* global DataTransfer, ClipboardEvent */
/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(
  process.env.POS_DELIVERY_QA_URL ?? "http://127.0.0.1:3467",
);
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const branch = { id: "local-qa-branch", name: "QA" };
const user = {
  id: "qa-user",
  branchId: branch.id,
  employeeId: "qa-employee",
  roles: ["CASHIER"],
  permissions: ["SHIFT_VIEW_OWN", "POS_USE", "PAYMENT_CREATE"],
};
const shift = {
  id: "local-delivery-qa",
  status: "OPEN",
  shiftNumber: 1,
  openedAt: "2026-12-11T09:00:00Z",
  openingBalance: "0",
  employee: { id: user.employeeId, firstName: "QA" },
  branch,
};
try {
  for (const width of [320, 390, 800, 1440]) {
    const orders = [];
    const ctx = await browser.newContext({
      viewport: { width, height: 844 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    await ctx.addInitScript(
      (actor) =>
        localStorage.setItem(
          "mazetto.auth.session",
          JSON.stringify({
            user: actor,
            tokens: { accessToken: "fixture", tokenType: "Bearer" },
          }),
        ),
      user,
    );
    await ctx.route("**/*",route=>new URL(route.request().url()).origin===base.origin?route.continue():route.abort());
    await ctx.route("**/api/v1/**", (route) => {
      assert.ok(
        ["127.0.0.1", "localhost"].includes(
          new URL(route.request().url()).hostname,
        ),
      );
      const req = route.request();
      const path = new URL(req.url()).pathname;
      let data = [];
      if (path.endsWith("/cash-register/shift")) data = shift;
      if (path.endsWith("/pos/catalog"))
        data = {
          branchId: branch.id,
          categories: [{ id: "qa", name: "QA" }],
          deliveryFee: 20000,
          products: [
            {
              id: "product-qa",
              categoryId: "qa",
              name: "Lavash QA",
              isCombo: false,
              sellingPrice: "12000",
              modifiers: [],
              variants: [],
            },
          ],
          paymentMethods: [
            { code: "CASH", name: "Naqd", active: true },
            { code: "CARD", name: "Karta", active: true },
          ],
        };
      if (path.endsWith("/pos/orders") && req.method() === "POST") {
        orders.push(req.postDataJSON());
        data = {
          order: {
            id: "fixture-" + orders.length,
            orderNumber: "QA-" + orders.length,
            total: "32000",
          },
          payment: { cashReceived: "0", change: "0" },
        };
      }
      return route.fulfill({ json: { success: true, data } });
    });
    const page = await ctx.newPage();
    await page.goto(new URL("/pos", base).href, {
      waitUntil: "domcontentloaded",
    });
    for (const payLater of [false, true]) {
      await page
        .getByRole("button", { name: /^Lavash QA, .*qo'shish$/ })
        .click({ timeout: 45000 });
      const pay = page
        .getByRole("button", { name: /To.lovga o.tish/ })
        .filter({ visible: true });
      if ((await pay.count()) === 0)
        await page
          .getByRole("button", { name: /^Buyurtma\s*\d/ })
          .filter({ visible: true })
          .first()
          .click();
      await pay.first().click();
      const sheet = page.getByRole("dialog");
      await sheet.getByRole("button", { name: "Yetkazib berish" }).click();
      const phone = sheet.getByLabel("Mijoz telefoni");
      await phone.pressSequentially("+998901234567");
      assert.equal(await phone.inputValue(), "(90) 123-45-67");
      const caret=await phone.evaluate(el=>{el.setSelectionRange(9,9);return el.selectionStart;});assert.equal(caret,9);
      await phone.press("Backspace");assert.equal(await phone.inputValue(),"(90) 124-56-7");
      await phone.fill("");
      await phone.evaluate(el=>{
        const data=new DataTransfer();data.setData("text/plain","+998 (90) 123-45-67");
        el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
      });
      assert.equal(await phone.inputValue(),"(90) 123-45-67");
      await phone.fill("+79012345678");assert.equal(await phone.inputValue(),"");
      assert.equal(await phone.getAttribute("aria-invalid"),"true");
      await phone.fill("00998901234567");assert.equal(await phone.inputValue(),"(90) 123-45-67");
      if(width<=390){
        await page.setViewportSize({width,height:500});
        await phone.focus();
        assert.ok(await phone.isVisible());
        await page.setViewportSize({width,height:844});
      }

      await sheet
        .getByLabel("Yetkazish manzili")
        .fill("Toshkent, QA ko‘chasi, 12-uy");
      await sheet
        .getByRole("button", {
          name: payLater ? "Yetkazilganda to‘lov olish" : "Hozir to‘lov olish",
        })
        .click();
      if (!payLater) {
        const card = sheet.getByRole("group", { name: /To.lov turi/ }).getByRole("button", { name: "Karta", exact: true });
        await card.click();
        assert.equal(await card.getAttribute("aria-pressed"), "true");
      }
      const feeField = sheet.getByLabel(/Yetkazish narxi/);
      const submit = sheet.getByRole("button", { name: payLater ? "Oshxonaga yuborish" : /To.lov va buyurtmani tasdiqlash/ });
      await phone.fill("9989012345678");
      assert.equal(await submit.isDisabled(), true);
      await phone.fill("901234567");
      assert.equal(await submit.isEnabled(), true);
      await phone.fill("+998901234567");
      await feeField.fill("900000000");
      assert.equal(await submit.isDisabled(), true);
      await sheet.getByRole("alert").filter({hasText:"100 000"}).waitFor();
      await feeField.fill("100001");
      assert.equal(await submit.isDisabled(), true);
      await feeField.fill("100000");
      assert.equal(await submit.isEnabled(), true);
      await feeField.fill("0");
      assert.equal(await submit.isEnabled(), true);
      await feeField.fill("20000");
      await sheet.getByText(/Yetkazish tarifi.*20.000.*32.000/).waitFor();
      await sheet
        .getByRole("button", {
          name: payLater
            ? "Oshxonaga yuborish"
            : /To.lov va buyurtmani tasdiqlash/,
        })
        .click();
      await page.getByRole("button", { name: "Yangi buyurtma" }).waitFor();
      if (payLater) {
        assert.match(
          await page.getByRole("dialog").innerText(),
          /Kuryer yetkazilganda/,
        );
        assert.equal(
          await page
            .getByRole("dialog")
            .getByRole("button", { name: "To'lovlar" })
            .count(),
          0,
        );
      }
      await page.getByRole("button", { name: "Yangi buyurtma" }).click();
    }
    assert.deepEqual(orders.map(order=>order.delivery.phone),["+998901234567","+998901234567"]);
    assert.deepEqual(
      orders.map((order) => [
        order.type,
        order.payLater,
        order.delivery.expectedFee,
        order.delivery.manualFee,
        order.payments,
      ]),
      [
        [
          "DELIVERY",
          false,
          20000,
          20000,
          [{ paymentMethodCode: "CARD", amount: 32000 }],
        ],
        ["DELIVERY", true, 20000, 20000, undefined],
      ],
    );
    console.log(
      `${width}px: POS manual delivery fee, card now or zero prepayment on delivery`,
    );
    await ctx.close();
  }
} finally {
  await browser.close();
}
