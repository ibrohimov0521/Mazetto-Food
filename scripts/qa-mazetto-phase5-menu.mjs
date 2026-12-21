import assert from "node:assert/strict";
import { chromium } from "playwright";
import { formatStorefrontProductCount } from "../apps/customer-web/lib/storefront-format.mjs";

const origin = new URL(process.env.QA_TELEGRAM ?? "http://127.0.0.1:39991");
assert.match(origin.origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/, "Loopback Telegram fixture only");
const food = { id: "food", name: "Lavashlar", code: "LAVASH", miniCategories: [] };
const drinks = { id: "drinks", name: "Ichimliklar", code: "DRINKS", miniCategories: [{ id: "water", name: "Oddiy suv", icon: "WATER" }] };
const make = (id, name, category, extra = {}) => ({ id, revision: "fixture", name, category, price: 25000, variants: [], modifiers: [], imageUrl: null, ...extra });
const products = [
  make("quick", "Lavash tezkor", food),
  make("config", "Lavash tanlov", food, { modifiers: [{ id: "cheese", name: "Pishloq", price: 3000, min: 0, max: 3 }] }),
  make("drink", "Suv", drinks, {miniCategoryId: "water"}),
];
const labels = {
  uz: { search: "Taom qidirish", clear: "Tozalash", none: "Mos taom topilmadi.", drinks: "Ichimliklar", types: "Ichimlik turlari", add: "Lavash tezkor miqdorini oshirish", remove: "Lavash tezkor miqdorini kamaytirish", choose: "Tanlash: Lavash tanlov", modifier: "Pishloq miqdorini oshirish", back: /Menyuga/, cart: /Savatni ochish/, continue: "Davom etish" },
  ru: { search: "Поиск блюда", clear: "Очистить", none: "Ничего не найдено.", drinks: "Напитки", types: "Виды напитков", add: "Lavash tezkor: увеличить количество", remove: "Lavash tezkor: уменьшить количество", choose: "Выбрать: Lavash tanlov", modifier: "Увеличить количество: Pishloq", back: /В меню/, cart: /Открыть корзину/, continue: "Продолжить" },
};
const browser = await chromium.launch();
const hit = async (node, name) => {
  const rect = await node.boundingBox();
  assert.ok(rect && rect.width >= 44 && rect.height >= 44, JSON.stringify({ name, rect }));
};
try {
  for (const width of [320, 390, 430, 768, 1440]) {
    for (const locale of ["uz", "ru"]) {
      const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 600, hasTouch: width < 600, serviceWorkers: "block" });
      try {
        await context.addInitScript((value) => localStorage.setItem("mazetto.telegram.locale", value), locale);
        const page = await context.newPage();
        const l = labels[locale];
        let qty = 0, adds = 0, mutations = 0;
        const cart = () => ({
          items: qty ? [{ id: "line", productId: "quick", name: "Lavash tezkor", variant: null, quantity: qty, unitPrice: "25000", lineTotal: String(qty * 25000), modifiers: [] }] : [],
          total: String(qty * 25000),
        });
        await context.route("**/*", async (route) => {
          const req = route.request(), u = new URL(req.url());
          if (u.hostname === "telegram.org" && u.pathname === "/js/telegram-web-app.js") return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"local-fixture-only",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}' });
          if (u.origin !== origin.origin) return route.abort();
          if (!u.pathname.startsWith("/api/v1/")) return route.continue();
          const action = u.pathname.split("/mini-app/")[1];
          assert.equal(req.postDataJSON().initData, "local-fixture-only");
          if (action === "menu") return route.fulfill({ json: { success: true, data: { products, categories: [food, drinks], linked: true, botLink: null, cart: cart() } } });
          if (action === "cart/view") return route.fulfill({ json: { success: true, data: cart() } });
          if (action === "cart") { qty++; adds++; mutations++; return route.fulfill({ json: { success: true, data: cart() } }); }
          if (action === "cart/quantity") {
            const request = req.postDataJSON();
            assert.equal(request.expected, qty);
            assert.ok(request.operation === "inc" || request.operation === "dec");
            qty += request.operation === "inc" ? 1 : -1; mutations++;
            return route.fulfill({ json: { success: true, data: { ...cart(), changed: true } } });
          }
          throw new Error("Unexpected fixture API: " + action);
        });
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.goto(new URL("/telegram", origin).href);
        const search = page.getByRole("searchbox", { name: l.search });
        await search.waitFor();
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        await hit(search, "search");
        await search.fill("cannot match product");
        await page.getByText(l.none, {exact:true}).waitFor();
        const clear = page.getByRole("button", { name: l.clear, exact: true });
        assert.equal(await clear.count(), 1);
        await clear.focus();
        await clear.press("Enter");
        assert.equal(await search.inputValue(), "");
        assert.ok(await search.evaluate((node) => document.activeElement === node));
        const drink = page.getByRole("button", { name: l.drinks, exact: true });
        await hit(drink, "category");
        await drink.click();
        await page.getByRole("navigation", { name: l.types }).getByRole("button", { name: "Oddiy suv" }).click();
        await page.getByText("Suv", {exact:true}).waitFor();
        await page.getByRole("button", { name: locale === "ru" ? "Все" : "Hammasi", exact: true }).first().click();
        const choose = page.locator("#telegram-product-config");
        await hit(choose, "configure");
        assert.equal(await page.getByRole("button", { name: l.choose, exact:true }).count(), 0);
        await choose.press("Enter");
        await page.getByRole("heading", { name: "Lavash tanlov" }).waitFor();
        const step = page.getByRole("button", { name: l.modifier, exact: true });
        await hit(step, "modifier stepper");
        assert.equal(mutations, 0, "An option button never adds a product");
        await page.getByRole("button", { name: l.back }).click();
        const add = page.getByRole("button", { name: l.add, exact: true });
        const remove = page.getByRole("button", { name: l.remove, exact: true });
        await hit(add, "quick plus");
        assert.equal(await add.textContent(), "+");
        assert.equal(await remove.isDisabled(), true);
        for (let n = 1; n <= 5; n++) {
          await add.click();
          await page.getByRole("button", { name: new RegExp(formatStorefrontProductCount(n, locale)) }).waitFor();
        }
        assert.equal(adds, 1);
        await hit(remove, "menu minus");
        await page.getByRole("button", { name: l.cart }).click();
        const pay = page.getByRole("button", { name: l.continue, exact: true });
        await hit(pay, "cart CTA");
        const cartMinus = page.getByRole("button", { name: locale === "ru" ? /Lavash tezkor: уменьшить/ : /Lavash tezkor soni kamaytirish/ });
        await hit(cartMinus, "cart minus");
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
        assert.deepEqual(errors, []);
        console.log(width + " " + locale + ": touch, optional add-ons, categories, quantities, continue and focus passed");
      } finally { await context.close(); }
    }
  }
} finally { await browser.close(); }
