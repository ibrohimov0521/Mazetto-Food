import assert from "node:assert/strict";
import { createServer } from "node:http";

const food = { id: "qa-food", name: "Sinov lavashlari", code: "LAVASH" };
const other = { id: "qa-drinks", name: "Sinov ichimliklari", code: "DRINKS" };
const variant = { id: "qa-standart", name: "450 g", sellingPrice: "25000", isDefault: true };
const make = (id, name, category = food) => ({
  id, name, categoryId: category.id, category, sellingPrice: "25000", variants: [{ ...variant, id: id + "-v" }], modifiers: [],
});
const detail = {
  ...make("qa-detail", "Sinov achchiq lavashi"),
  description: "Sinov achchiq lavashi. Achchiq qalampir va go‘sht bilan. To‘liq retsept izohi fixture.",
  modifiers: Array.from({length: 9}, (_, i) => ({
    minSelect: 0, maxSelect: 1, modifier: { id: "qa-mod-" + (i + 1), name: "Sinov qo‘shimcha " + (i + 1), price: "3000" },
  })),
};
const quick = make("qa-quick", "Sinov oddiy lavash");
const products = [quick, ...Array.from({length: 12}, (_, i) => make("qa-similar-" + i, "Sinov mos lavash " + i)), detail, make("qa-other", "Sinov bir dona choy", other)];

function fixturePayload(pathname, searchParams) {
  if (pathname === "/api/v1/customer/menu/categories") return [food, other];
  if (pathname === "/api/v1/customer/menu/products") {
    const id = searchParams.get("categoryId");
    return id ? products.filter(({categoryId}) => categoryId === id) : products;
  }
  if (pathname.startsWith("/api/v1/customer/menu/products/")) return products.find(({id}) => id === pathname.split("/").at(-1));
  if (pathname === "/api/v1/customer/branches") return [];
  return [];
}

if (process.argv.includes("--fixture")) {
  createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (request.method !== "GET") { response.writeHead(405).end(); return; }
    const data = fixturePayload(url.pathname, url.searchParams);
    response.writeHead(data === undefined ? 404 : 200, {"content-type":"application/json"});
    response.end(JSON.stringify({ success: data !== undefined, data }));
  }).listen(Number(process.env.QA_FIXTURE_PORT ?? 39784), "127.0.0.1");
} else {
  const { chromium } = await import("playwright");
  const base = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39785");
  assert.equal(base.hostname, "127.0.0.1", "Use only the isolated browser preview");
  const uzPrefix = process.env.QA_UZ_PREFIX ?? "";
  const browser = await chromium.launch();
  try {
    for (const width of [320, 390, 768, 1440]) {
      for (const locale of process.env.QA_LOCALE ? [process.env.QA_LOCALE] : ["uz", "ru"]) {
        const ru = locale === "ru";
        const basePath = ru ? "/ru" : uzPrefix;
        const page = await browser.newPage({ viewport: {width, height: 820}, reducedMotion: "reduce" });
        const api = [];
        const faults = [];
        try {
          page.on("pageerror", (err) => faults.push(err.message));
          await page.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin !== base.origin || !["GET", "HEAD"].includes(request.method())) return route.abort();
            if (!url.pathname.startsWith("/api/v1/")) return route.continue();
            api.push(url);
            const data = fixturePayload(url.pathname, url.searchParams);
            return route.fulfill({ status: data === undefined ? 404 : 200, json: { success: data !== undefined, data } });
          });
          const href = new URL(basePath + "/product/qa-detail?category=qa-food&product=qa-detail&q=sinov", base);
          await page.goto(href.href, {waitUntil:"domcontentloaded"});
          const dock = page.locator("[data-product-purchase-dock]");
          await dock.waitFor();
          assert.equal(await page.locator(".mf-bottom-nav").count(), 0);
          assert.equal(await page.locator("input[type=search]").count(), 0);
          assert.equal(await page.locator("[data-product-card]").count(), 0);
          assert.equal(await page.locator("input[type=radio]").count(), 0);
          await page.getByText("450 g", {exact:true}).waitFor();
          await page.getByText(/To‘liq retsept izohi fixture/).waitFor();
          const add = dock.getByRole("button", { name: ru ? /в корзину|добавить/i : /savat/i });
          const up = dock.getByRole("button", {name: ru ? /Увеличить/ : /oshirish/});
          const notes = page.locator("textarea");
          await page.getByRole("checkbox", { name: /Sinov qo‘shimcha 9/ }).check();
          await notes.scrollIntoViewIfNeeded();
          await notes.focus();
          await notes.fill("Fixture-only note");
          const dockBox = await dock.boundingBox();
          const noteBox = await notes.boundingBox();
          assert(dockBox.height >= 56 && dockBox.y + dockBox.height <= 821, "Dock in viewport");
          assert(noteBox.y + noteBox.height <= dockBox.y + 1, "Notes must scroll fully clear of the dock");
          await up.focus();
          await page.keyboard.press("Enter");
          assert.match((await add.innerText()).replace(/\s/g,""), /56000/);
          await add.click();
          const localCart = await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]"));
          assert.equal(localCart[0]?.quantity, 2);
          assert.equal(localCart[0]?.notes, "Fixture-only note");
          assert.equal(localCart[0]?.modifiers?.[0]?.modifierId, "qa-mod-9");
          const related = page.getByRole("region", {name: ru ? "Похожие блюда" : "O‘xshash taomlar"});
          await related.waitFor();
          assert.equal(await related.locator("li").count(), 4);
          assert.equal(await related.getByText("Sinov bir dona choy", {exact:true}).count(), 0);
          assert(api.some((entry) => entry.pathname.endsWith("/customer/menu/products") && entry.searchParams.get("categoryId") === food.id));
          assert(!api.some((entry) => entry.pathname.endsWith("/customer/menu/products") && !entry.searchParams.get("categoryId")), "No second full-catalog request");
          assert(!api.some((entry) => entry.pathname.endsWith("/customer/menu/products/qa-detail")), "SSR detail is not re-requested without a branch");
          const back = page.getByRole("link", {name: ru ? "Вернуться в меню" : /Menyuga qaytish/i}).last();
          assert.match((await back.getAttribute("href")) ?? "", /menu\?category=qa-food&product=qa-detail&q=sinov/);
          await back.click();
          await page.waitForURL(/menu\?category=qa-food/);
          const config = page.locator("#menu-product-qa-detail");
          const oneTap = page.locator("#menu-product-qa-quick");
          await page.waitForFunction(() => {
            const row = document.getElementById("menu-product-qa-detail");
            if (!row) return false;
            const rect = row.getBoundingClientRect();
            return window.scrollY > 0 && rect.top >= 0 && rect.top < 300;
          }, null, {timeout: 6000});
          const blurb = config.locator(".mf-product-description");
          await blurb.waitFor({ state: "visible" });
          assert.ok(await blurb.evaluate((node) => node.scrollHeight <= node.clientHeight + 1 && node.scrollWidth <= node.clientWidth + 1),
            "A compact product card shows the provided short description without clipping it");
          const configure = config.getByRole("link", {name: ru ? /Выбрать.*(добавки|параметры|вариант)/i : /tanlash/i});
          await configure.waitFor();
          assert.match(await configure.innerText(), ru ? /Выбрать/ : /Tanlash/);
          const oneTapButton = oneTap.getByRole("button", {name: ru ? /Добавить.*корзин/i : /savat/i});
          assert.equal(await oneTapButton.innerText(), "");
          for (const [action, card] of [[configure, config], [oneTapButton, oneTap]]) {
            const box = await action.boundingBox();
            const priceBox = await card.locator(".mf-product-price").boundingBox();
            assert(box.width >= 44 && box.height >= 44);
            const face = await action.evaluate((node) => {
              const style = getComputedStyle(node, "::before");
              return parseFloat(style.top) + parseFloat(style.bottom);
            });
            assert.equal(face, 12, "The smaller painted face preserves the full touch target");
            assert(priceBox.y < box.y + box.height && priceBox.y + priceBox.height > box.y, "Price/action share the same initial row");
          }
          const initial = await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]").length);
          await oneTapButton.focus();
          await page.keyboard.press("Enter");
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]").length), initial + 1);
          assert.match(page.url(), /\/menu\?/);
          await configure.click();
          await page.waitForURL(/\/product\/qa-detail/);
          assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]").length), initial + 1);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
          assert.deepEqual(faults, []);
          console.log(width + " " + locale + ": dock, full options, related, return, and distinct keyboard/touch actions");
        } finally { await page.close(); }
      }
    }
  } finally { await browser.close(); }
}
