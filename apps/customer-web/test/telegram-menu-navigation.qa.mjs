/* global document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3951").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this fixture only against the local customer app.");

const products = Array.from({ length: 24 }, (_, i) => ({
  id: "p" + i,
  revision: "fixture",
  name: i === 23 ? "Qo‘y go‘shtli lavash" : "Lavash " + i,
  price: 20000,
  description: i === 23 ? "Sinov tarkibi" : null,
  imageUrl: null,
  category: { id: "lavash", name: "Lavashlar" },
  variants: [],
  modifiers: [
    { id: "no-cucumber", name: "Bodiringsiz", min: 0, max: 1, price: 0 },
  ],
}));
products.push({
  ...products[0],
  id: "juice",
  name: "Anor sharbati",
  category: { id: "drinks", name: "Ichimliklar" },
  miniCategoryId: "juice-group",
}, {
  ...products[0],
  id: "water",
  name: "Tog‘ suvi",
  category: { id: "drinks", name: "Ichimliklar" },
  miniCategoryId: "water-group",
});
const categories = [
  { id: "lavash", name: "Lavashlar", code: "LAVASH", miniCategories: [] },
  { id: "drinks", name: "Ichimliklar", code: "DRINKS", miniCategories: [
    { id: "juice-group", name: "Sharbatlar", icon: "JUICE" },
    { id: "water-group", name: "Oddiy suv", icon: "WATER" },
  ] },
];
products[23].modifiers.push(
  { id: "extra-cheese", name: "Qo‘shimcha pishloq", min: 0, max: 2, price: 3000, imageUrl: "/addons/extra-cheese.webp" },
  { id: "no-tomato", name: "Pomidorsiz", min: 1, max: 1, price: 0 },
);
const modified = {
  items: [
    {
      id: "row",
      name: products[23].name,
      variant: null,
      quantity: 1,
      unitPrice: "20000",
      lineTotal: "26000",
      modifiers: [
        { name: "Bodiringsiz", quantity: 1, price: "0" },
        { name: "Qo‘shimcha pishloq", quantity: 2, price: "3000" },
        { name: "Pomidorsiz", quantity: 1, price: "0" },
      ],
    },
  ],
  total: "26000",
};
const empty = { items: [], total: "0" };
const browser = await chromium.launch({
  executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH,
});

try {
  for (const width of [320, 390, 430]) {
    const page = await browser.newPage({
      viewport: { width, height: 660 },
      isMobile: true,
      hasTouch: true,
    });
    let linked = width !== 430;
    let cart = empty;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (
        url.hostname === "telegram.org" &&
        url.pathname === "/js/telegram-web-app.js"
      ) {
        return route.fulfill({
          contentType: "application/javascript",
          body: `
          window.Telegram={WebApp:{
            initData:"fixture-only", ready(){}, expand(){}, requestContact(cb){cb(false)},
            BackButton:{show(){window.fixtureBackVisible=true},hide(){window.fixtureBackVisible=false},
              onClick(cb){window.fixtureBack=cb},offClick(){delete window.fixtureBack}}
          }};
        `,
        });
      }
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const action = url.pathname.split("/mini-app/")[1];
      assert.equal(route.request().postDataJSON().initData, "fixture-only");
      let data;
      if (action === "menu") data = { products, categories, linked, cart, botLink: null };
      else if (action === "cart/view") data = cart;
      else if (action === "cart") {
        assert.deepEqual(route.request().postDataJSON().modifiers, [
          { modifierId: "no-cucumber", quantity: 1 },
          { modifierId: "extra-cheese", quantity: 2 },
          { modifierId: "no-tomato", quantity: 1 },
        ]);
        cart = modified;
        data = cart;
      } else {
        return route.abort();
      }
      return route.fulfill({ json: { success: true, data } });
    });
    await page.goto(origin + "/telegram");
    const search = page.getByRole("searchbox", { name: "Taom qidirish" });
    await search.fill("qo'y go'shtli");
    await page.getByRole("button", { name: /^Qo‘y go‘shtli lavash \d/ }).waitFor();
    assert.equal(
      await page.getByRole("button", { name: /Lavash 0/ }).count(),
      0,
    );
    await search.fill("no matching product");
    await page.getByText("Mos taom topilmadi.").waitFor();
    await page
      .getByRole("button", { name: "Barcha taomlarni ko‘rish" })
      .click();
    await page
      .getByRole("button", { name: "Ichimliklar", exact: true })
      .click();
    await page.getByText("Anor sharbati", { exact: true }).waitFor();
    assert.equal(await page.getByText("Lavash 0", { exact: true }).count(), 0);
    const groups = page.getByRole("navigation", { name: "Ichimlik turlari" });
    assert.ok((await groups.boundingBox()).y > (await page.getByRole("navigation", { name: "Taom kategoriyalari" }).boundingBox()).y);
    await groups.getByRole("button", { name: "Oddiy suv" }).click();
    await page.getByText("Tog‘ suvi", { exact: true }).waitFor();
    assert.equal(await page.getByText("Anor sharbati", { exact: true }).count(), 0);
    await groups.getByRole("button", { name: "Sharbatlar" }).click();
    await page.getByText("Anor sharbati", { exact: true }).waitFor();
    assert.equal(await page.getByText("Tog‘ suvi", { exact: true }).count(), 0);
    await groups.getByRole("button", { name: "Barchasi" }).click();
    await page.getByText("Tog‘ suvi", { exact: true }).waitFor();

    if (!linked) {
      await page
        .getByRole("button", { name: "Buyurtmalar", exact: true })
        .click();
      await page.getByText(/Buyurtmalaringizni ko‘rish uchun/).waitFor();
      await page.getByRole("button", { name: "Telefonni bog‘lash" }).click();
      await page
        .getByRole("status")
        .getByText(/Telefon ulashilmadi/)
        .waitFor();
      await page.getByRole("button", { name: "Menyu", exact: true }).click();
      await page.getByText("Anor sharbati", { exact: true }).waitFor();
      linked = true;
      await page.reload();
    }

    await page.getByRole("button", { name: "Lavashlar", exact: true }).click();
    assert.equal(await groups.count(), 0);
    const product = page.getByRole("button", { name: /^Qo‘y go‘shtli lavash \d/ });
    await product.scrollIntoViewIfNeeded();
    const scroll = await page.evaluate(() => window.scrollY);
    await product.click({ position: { x: 20, y: 20 } });
    await page.getByText("Sinov tarkibi").waitFor();
    await page.waitForFunction(() => window.fixtureBackVisible === true);
    const addons = page.getByRole("region", { name: "Qo'shimchalar" });
    assert.deepEqual(await addons.locator("legend").allTextContents(), [
      "Miqdori sozlanadigan",
      "Belgilab tanlanadigan",
    ]);
    const byQuantity = addons.getByRole("group", { name: "Miqdori sozlanadigan" });
    const bySelection = addons.getByRole("group", { name: "Belgilab tanlanadigan" });
    assert.equal(await byQuantity.getByRole("checkbox").count(), 0);
    assert.equal(await bySelection.getByRole("button").count(), 0);
    await bySelection.getByRole("checkbox", { name: /Bodiringsiz/ }).check();
    const required = bySelection.getByRole("checkbox", { name: /Pomidorsiz/ });
    assert.equal(await required.isChecked(), true);
    assert.equal(await required.isDisabled(), true);
    const plus = byQuantity.getByRole("button", { name: /pishloq miqdorini oshirish/ });
    const minus = byQuantity.getByRole("button", { name: /pishloq miqdorini kamaytirish/ });
    assert.equal(await minus.isDisabled(), true);
    await plus.click();
    await plus.click();
    assert.equal(await plus.isDisabled(), true);
    await minus.click();
    assert.equal(await plus.isEnabled(), true);
    await plus.click();
    const addToCart = page.getByRole("button", { name: /Savatga qo‘shish · 26.000/ });
    await addToCart.click();
    await page
      .getByRole("status")
      .getByText(/savatga qo‘shildi/)
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "Lavashlar", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    await page.waitForFunction(
      (y) => Math.abs(window.scrollY - y) < 12,
      scroll,
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.id),
      "telegram-product-p23",
    );
    assert.equal(await page.evaluate(() => window.fixtureBackVisible), false);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const sticky = page.getByRole("button", { name: /Savatni ochish · 1 ta/ });
    await page.waitForFunction(() => [...document.querySelectorAll("main button")].some(
      (element) => {
        if (!element.textContent?.includes("Savatni ochish · 1 ta")) return false;
        const box = element.getBoundingClientRect();
        return window.getComputedStyle(element).visibility === "visible" && box.top >= 0 && box.bottom <= window.innerHeight;
      },
    ));
    const rect = await sticky.boundingBox();
    assert.ok(
      rect && rect.y >= 0 && rect.y + rect.height <= 660,
      "Cart button must be available without scrolling",
    );
    await sticky.click();
    await page.getByRole("heading", { name: "Savat" }).waitFor();
    await page
      .getByRole("list", { name: "Tanlangan qo‘shimchalar" })
      .getByText("Bodiringsiz")
      .waitFor();
    await page
      .getByText(/26.000 so‘m/)
      .first()
      .waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
      true,
    );
    console.log(
      `Telegram menu navigation / cart / scroll passed at ${width}px.`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
