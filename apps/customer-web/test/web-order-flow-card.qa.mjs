/* global document, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.argv[2] ?? "http://localhost:4024").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch();
try {
  for (const [width, height] of [[320, 640], [390, 780], [768, 880], [1440, 950]]) {
    for (const locale of ["uz", "ru"]) {
      const page = await browser.newPage({ viewport: { width, height }, serviceWorkers:"block" });
      try {
        const path = locale === "ru" ? "/ru/menu" : "/menu";
        await page.addInitScript(() => localStorage.setItem("mazetto.customer.splash.seen", "1"));
        await page.route("**/*", (route) => {
          const request=route.request();
          if (new URL(request.url()).origin !== origin) return route.abort();
          if (["GET","HEAD"].includes(request.method())) return route.continue();
          return route.abort();
        });
        await page.goto(origin + path);
        const cards = page.locator("article[data-product-card]");
        const optional = cards.filter({has:page.getByRole("link",{name:"Sinov lavash",exact:true})});
        const size = cards.filter({has:page.getByRole("link",{name:"Variantli lavash",exact:true})});
        const required = cards.filter({has:page.getByRole("link",{name:"Majburiy lavash",exact:true})});
        const plus = optional.locator("button[data-compact-control=add]");
        const minus = optional.locator("button[data-compact-control=step]");
        const qty = optional.locator("output");
        await plus.waitFor();
        assert.equal(await optional.count(),1);
        assert.equal(await minus.isDisabled(),true);
        assert.equal(await qty.textContent(),"0");
        for (const target of [plus,minus]) {
          const rect=await target.boundingBox();
          assert.ok(rect && rect.width >= 44 && rect.height >= 44);
        }
        await plus.click();
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]")[0]?.quantity===1);
        const [row] = await page.evaluate(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]"));
        assert.equal(row.productId,"fixture-optional");
        assert.equal(row.variantId,"small");
        assert.deepEqual(row.modifiers,[]);
        assert.equal(new URL(page.url()).pathname,path);
        await plus.click();
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]")[0]?.quantity===2);
        await minus.click();
        await page.waitForFunction(() => JSON.parse(localStorage.getItem("mazetto.customer.cart") ?? "[]")[0]?.quantity===1);
        for (const card of [size, required]) {
          assert.equal(await card.locator("button[data-compact-control=add]").isDisabled(),true);
          assert.equal(await card.locator("button[data-compact-control=step]").isDisabled(),true);
          assert.equal(await card.locator("[data-compact-control=choose]").count(),0);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
        if (width === 390 && locale === "uz" && process.env.MAZETTO_SCREENSHOT_DIR) {
          await page.screenshot({path:process.env.MAZETTO_SCREENSHOT_DIR+"/Web-menyu.png", animations:"disabled"});
        }
        await optional.getByRole("link",{name:"Sinov lavash",exact:true}).click();
        await page.getByRole("checkbox",{name:/Soussiz/}).waitFor();
        assert.ok(new URL(page.url()).pathname.endsWith("/product/fixture-optional"));
        console.log(width,locale,"quantity, optional product form, mandatory size/extra, no overflow PASS");
      } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
