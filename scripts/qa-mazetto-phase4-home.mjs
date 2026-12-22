import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "playwright";

// Preview with CUSTOMER_SEO_API_URL and API_INTERNAL_URL pointed to this
// fixture port; QA_UZ_PREFIX=/uz is only for explicit-locale loopback builds.
const base = new URL(process.env.QA_WEB ?? "http://127.0.0.1:39883");
assert.ok(["127.0.0.1","localhost"].includes(base.hostname), "Use an isolated loopback preview.");
const apiPort = Number(process.env.QA_HOME_API_PORT ?? "39882");
const category = { id: "category", code: "LAVASH", name: "Lavashlar" };
const product = { id: "product", categoryId: category.id, category, name: "QA lavash", sellingPrice: "20000", isRecommended: true, variants: [], modifiers: [], imageUrl: "/menu-media/source/categories/lavash.webp" };
const artwork = { imageUrl: "/menu-media/source/categories/sets.webp", mobileImageUrl: "/menu-media/source/categories/burger.webp" };
const slide = { id: "configured-photo", title: "QA photo", sortOrder: 0, ...artwork };
const promotion = { id: "configured-promo", title: "QA campaign", targetUrl: "/menu?category=category", sortOrder: 0, ...artwork };
const secondPromo = { ...promotion, id: "configured-promo-two", title: "QA second offer", targetUrl: "/product/product", sortOrder: 1 };
const caseData = {
  active: { heroSlides: [slide], promotions: [promotion, secondPromo] },
  photos: { heroSlides: [slide], promotions: [] },
  two: { heroSlides: [slide], promotions: [promotion] },
  none: { heroSlides: [{ ...slide, id: "product-" + product.id, product }], promotions: [] },
};
let current = "active";
const fixture = createServer((req, res) => {
  if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
  const url = new URL(req.url, base);
  const data = url.pathname.endsWith("/customer/home") ? caseData[current]
    : url.pathname.endsWith("/menu/categories") ? [category]
      : url.pathname.endsWith("/menu/products") ? [product] : [];
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ success: true, data }));
});
await new Promise((resolve) => fixture.listen(apiPort, "127.0.0.1", resolve));

const browser = await chromium.launch();
async function open(width, locale, scheme, variant) {
  current = variant;
  const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: scheme, serviceWorkers: "block", reducedMotion: "reduce" });
  await context.addInitScript((theme) => {
    localStorage.setItem("mazetto.customer.theme", theme);
    localStorage.setItem("mazetto.customer.splash.seen", "1");
  }, scheme);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base.origin) return route.abort();
    if (route.request().method() !== "GET") return route.abort();
    if (url.pathname.endsWith("/customer/home") && url.pathname.startsWith("/api/")) {
      return route.fulfill({ json: { success: true, data: caseData[variant] } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(new URL((locale === "ru" ? "/ru" : process.env.QA_UZ_PREFIX ?? "/") + "?qa=" + variant, base).href);
  const search = page.getByRole("searchbox");
  await search.waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), locale);
  const first = page.locator(".mf-studio-category").first();
  await first.waitFor();
  return { page, context };
}

try {
  for (const width of [320, 390, 768, 1440]) {
    for (const locale of process.env.QA_LOCALE ? [process.env.QA_LOCALE] : ["uz", "ru"]) {
      for (const scheme of ["light", "dark"]) {
        const { page, context } = await open(width, locale, scheme, "active");
        try {
          const campaign = page.locator("[data-home-campaign]");
          await campaign.waitFor();
          const promo = campaign.getByRole("link", { name: /QA campaign/ });
          await promo.waitFor();
          assert.match(await promo.getAttribute("href"), /\/menu\?category=category$/);
          assert.equal(await campaign.locator(".mf-studio-campaign-card").count(), 2);
          const more = campaign.locator(".mf-studio-campaign-all");
          await more.click();
          assert.equal(await campaign.locator(".mf-studio-campaign-card").count(), 3);
          const second = campaign.getByRole("link", { name: /QA second offer/ });
          assert.match(await second.getAttribute("href"), /\/product\/product$/);
          assert.deepEqual(await campaign.locator(".mf-studio-campaign-copy strong").allTextContents(), ["QA campaign", "QA photo", "QA second offer"]);
          const y = async (selector) => (await page.locator(selector).first().boundingBox()).y;
          if (width < 768) assert.ok(await y("form[role=search]") < await y("[data-home-campaign]"));
          assert.ok(await y("[data-home-campaign]") < await y(".mf-studio-category"));
          assert.ok(await y(".mf-studio-category") < await y(".mf-home-products"));
          assert.equal(await campaign.locator(".mf-studio-campaign-grid").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
          await page.keyboard.press("Tab");
          await promo.focus();
          assert.equal(await promo.evaluate((el) => el.matches(":focus-visible")), true);
          const photo = campaign.getByRole("button", { name: /QA photo/ });
          await photo.focus();
          await page.keyboard.press("Enter");
          await page.getByRole("dialog", { name: "QA photo" }).waitFor();
          await page.keyboard.press("Escape");
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          assert.equal(await photo.evaluate((el) => document.activeElement === el), true);
          const contact = page.getByRole("contentinfo");
          const call = contact.locator("[data-contact-phone]");
          assert.match(await call.getAttribute("href"), /^tel:\+998\d{9}$/);
          const location = contact.locator("summary");
          assert.equal((await location.textContent()).trim(), locale === "ru" ? "Адрес" : "Manzil");
          assert.match(await call.textContent(), locale === "ru" ? /Позвонить/ : /Qo‘ng‘iroq/);
          const providers = contact.locator("details a");
          assert.equal(await providers.first().isVisible(), false);
          await location.focus();
          await page.keyboard.press("Enter");
          assert.equal(await providers.first().isVisible(), true);
          await page.keyboard.press("Tab");
          assert.equal(await providers.first().evaluate((el) => document.activeElement === el), true);
          assert.match(await providers.nth(0).getAttribute("href"), /yandex\.uz/);
          assert.match(await providers.nth(1).getAttribute("href"), /share\.google/);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
          assert.ok((await call.boundingBox()).height >= 44);
          assert.ok((await location.boundingBox()).height >= 44);
          const footprint = await page.evaluate(() => {
            const assets = performance.getEntriesByType("resource");
            return {
              js: assets.filter((entry) => new URL(entry.name).pathname.endsWith(".js")).length,
              css: assets.filter((entry) => new URL(entry.name).pathname.endsWith(".css")).length,
              campaignArt: assets.filter((entry) => /categories%2F(?:burger|sets)/.test(entry.name)).length,
            };
          });
          console.log(width, locale, scheme, footprint);
        } finally { await context.close(); }
      }
    }
  }
  for (const variant of ["photos", "two", "none"]) {
    const { page, context } = await open(390, process.env.QA_LOCALE || "uz", "light", variant);
    try {
      if (variant === "photos" || variant === "two") {
        const campaignStory = page.locator("[data-home-campaign] .mf-studio-campaign-card");
        await campaignStory.first().waitFor();
        assert.equal(await campaignStory.count(),variant==="two"?2:1);
        assert.equal(await page.locator("[data-home-campaign] .mf-studio-campaign-all").count(),0);
      } else {
        await page.locator("[data-home-campaign]").waitFor({ state: "hidden" });
        const regular = page.locator("[data-home-gallery]");
        await regular.waitFor();
        assert.equal(await regular.locator("img").first().getAttribute("loading"), "lazy");
        assert.ok((await page.locator(".mf-home-products").first().boundingBox()).y < (await regular.boundingBox()).y);
      }
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await new Promise((resolve) => fixture.close(resolve));
}
