import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39790");
assert.match(base.origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/, "Use an isolated preview");
const customer = { id: "qa-suggest-customer", name: "QA", phone: "+998900000001", refreshToken: "ignored" };
const accessToken = "qa-suggestion", tokenType = "Bearer";
const selection = { selection: { type: "PICKUP", branchId: "qa-branch", branchName: "QA Branch", branchAddress: "QA", location: null }, confirmed: true };
const meal = { key: "qa-burger-base--", productId: "qa-burger", productName: "Original Meal QA", imageUrl: null, unitPrice: "25000", quantity: 2, modifiers: [] };
const makeProduct = (id, code, sellingPrice, variants = []) => ({ id: "qa-" + id, categoryId: code, category: { id: code, name: code, code }, name: id, sellingPrice,
  imageUrl: code === "DRINKS" ? "/menu-media/source/categories/drinks.webp"
    : code === "SAUCES" ? "/menu-media/source/products/ketchup.webp"
    : code === "FAST_FOOD" ? "/menu-media/source/products/kartoshka-fri-kichik-100gr.webp" : null,
  modifiers: [], variants });
const catalog = [
  makeProduct("burger", "BURGER", "25000"), makeProduct("fries", "FAST_FOOD", "4000"),
  makeProduct("cola", "DRINKS", "7000", [{ id: "qa-cola-default", name: "Standart", isDefault: true, sellingPrice: "8000" }]),
  makeProduct("qa-water", "DRINKS", "3000"), makeProduct("qa-chili", "SAUCES", "4500"),
  makeProduct("sauce", "SAUCES", "4000", [{ id: "qa-sauce-small", name: "Small", isDefault: true, sellingPrice: "3000" }, { id: "qa-sauce-large", name: "Large", sellingPrice: "4000" }]),
];
const browser = await chromium.launch();
try {
  for (const width of [320, 390, 430, 768, 1440]) {
    for (const locale of (process.env.QA_SUGGEST_LOCALES ?? "uz,ru").split(",")) {
      const ru = locale === "ru";
      for (const [signedIn, confirmed] of [[false, false], [false, true], [true, true]]) {
        const starter = confirmed ? meal : { ...meal, imageUrl: "/menu-media/source/products/chizburger.webp" };
        const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: "block", reducedMotion: "reduce" });
        try {
          await ctx.addInitScript(({ starter, selection, signedIn, confirmed, customer }) => {
            localStorage.setItem("mazetto.customer.splash.seen", "1");
            localStorage.setItem("mazetto.customer.cart", JSON.stringify([starter]));
            if (confirmed) localStorage.setItem("mazetto.customer.fulfillment." + (signedIn ? customer.id : "guest"), JSON.stringify(selection));
            if (signedIn) localStorage.setItem("mazetto.customer.session", JSON.stringify(customer));
          }, { starter, selection, signedIn, confirmed, customer });
          await ctx.routeWebSocket("**/socket.io/**", (socket) => socket.close());
          let catalogReads = 0, writes = 0;
          const quotes = [];
          await ctx.route("**/*", async (route) => {
            const req = route.request(), url = new URL(req.url());
            if (url.origin !== base.origin) return route.abort();
            const result = (data) => route.fulfill({ json: { success: true, data } });
            if (url.pathname === "/api/v1/customer/auth/refresh" && req.method() === "POST") {
              return signedIn ? result({ customer, tokens: { accessToken, tokenType } }) : route.fulfill({ status: 401, json: { success: false } });
            }
            if (url.pathname === "/api/v1/customer/checkout/quote" && req.method() === "POST") {
              assert.equal(req.headers().authorization, "Bearer " + accessToken);
              const body = req.postDataJSON();
              quotes.push(body);
              // Different from local catalog subtotal intentionally to prove real quote precedence.
              const amount = body.items.length > 1 ? "59999" : "51000";
              return result({ subtotal: amount, deliveryFee: "0", total: amount, ...(body.compareSet ? {
                setComparison: { productId: "qa-set", name: "Fixture Set", subtotal: "55000.00", savings: "4999.00" },
              } : {}) });
            }
            if (!["GET", "HEAD"].includes(req.method())) { writes++; return route.abort(); }
            if (url.pathname === "/api/v1/customer/menu/products") {
              catalogReads += Number(url.searchParams.has("branchId") === confirmed);
              const data = !confirmed
                ? [{ ...makeProduct("other-branch", "DRINKS", "7000"), branchId: "other" }, ...catalog]
                : url.searchParams.get("branchId") === "qa-branch" ? catalog : catalog.slice(0,1);
              return result(data);
            }
            if (url.pathname === "/api/v1/customer/branches") return result([{ id: "qa-branch", name: "QA Branch", acceptsOrders: true }]);
            if (url.pathname.startsWith("/api/v1/")) return result([]);
            return route.continue();
          });
          const page = await ctx.newPage();
          page.setDefaultTimeout(12000);
          const pageErrors = [];
          page.on("pageerror", (err) => pageErrors.push(err.message));
          await page.goto(new URL((ru ? "/ru" : process.env.QA_UZ_PREFIX ?? "") + "/cart", base).href);
          const aside = page.locator("[data-cart-suggestions]");
          const add = aside.getByRole("button", { name: ru ? "Добавить в корзину: cola" : "cola savatga qo'shish", exact: true });
          await add.waitFor();
          await aside.scrollIntoViewIfNeeded();
          const labels = ru ? ["Напитки", "Соусы", "Закуски"] : ["Ichimliklar", "Souslar", "Gazaklar"];
          assert.deepEqual(await aside.locator("h3").allTextContents(), labels);
          assert.equal(await aside.getByRole("article").count(), 5);
          if (!confirmed && width === 390) {
            await page.waitForFunction(() => {
              const photos = document.querySelectorAll("[data-cart-suggestions] article img");
              return photos.length === 5 && [...photos].every((img) => img.complete && img.naturalWidth > 0);
            });
            if (process.env.MAZETTO_SCREENSHOT_DIR) {
              await aside.screenshot({ path: process.env.MAZETTO_SCREENSHOT_DIR + "/cart-" + locale + ".jpg", animations: "disabled" });
            }
          }
          assert.equal(await aside.getByText("other-branch").count(), 0);
          assert.equal(await aside.getByText("fries").count(), 1);
          assert.doesNotMatch(await aside.innerText(), /скидк|эконом|tejash|chegirma/i);
          const choose = aside.getByRole("link", { name: ru ? "Выбрать вариант: sauce" : "sauce: turini tanlash" });
          for (const target of [add, choose]) {
            const bounds = await target.boundingBox();
            assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
          }
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "No sideways scroll; desktop scrollbar may reduce the content width");
          if (signedIn) await page.getByText(/51\s000/).last().waitFor();
          await add.focus();
          await page.keyboard.press("Enter");
          await add.waitFor({ state: "detached" });
          await page.waitForFunction(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]").length === 2);
          const cart = await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]"));
          assert.deepEqual(cart[0], starter);
          assert.equal(cart[1].variantId, "qa-cola-default");
          assert.equal(cart[1].unitPrice, "8000");
          assert.deepEqual(await aside.locator("h3").allTextContents(), labels.slice(1));
          assert.equal(await aside.getByRole("article").count(), 3);
          if (signedIn) {
            await page.getByText(/59\s999/).last().waitFor();
            assert.deepEqual(quotes.at(-1).items.map((item) => item.productId), ["qa-burger", "qa-cola"]);
            assert.equal(quotes.at(-1).branchId, "qa-branch");
            assert.equal(quotes.at(-1).items[1].unitPrice, undefined);
            assert.ok(quotes.every((quote) => !quote.compareSet), "No comparison request before the customer asks");
            const compare = page.getByRole("button",{name:ru ? "Проверить наборы" : "Mos setni tekshirish"});
            await compare.click();
            await page.getByText(/Fixture Set.*4\s999/).waitFor();
            assert.equal(quotes.at(-1).compareSet, true);
            assert.equal(quotes.filter((quote) => quote.compareSet).length, 1);
            assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]")), cart);
            const link = page.getByRole("link",{name:ru ? "Посмотреть набор" : "Setni ko‘rish"});
            assert.match(await link.getAttribute("href"), /\/product\/qa-set$/);
            await page.getByRole("button",{name:ru ? /Original Meal QA.*увеличить количество/i : /Original Meal QA.*oshirish/i}).first().click();
            await link.waitFor({state:"detached"});

          } else {
            assert.equal(quotes.length, 0);
          }
          assert.equal(catalogReads, 1, "quantity changes don't refetch the branch catalog");
          assert.equal(writes, 0, "no business write");
          assert.deepEqual(pageErrors, []);
          console.log("PASS", width, locale, signedIn ? "account + canonical quote" : confirmed ? "guest" : "guest before branch selection");
        } finally { await ctx.close(); }
      }
    }
  }
} finally { await browser.close(); }
