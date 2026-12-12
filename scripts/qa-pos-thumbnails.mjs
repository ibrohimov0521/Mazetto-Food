import assert from "node:assert/strict";
import { chromium } from "playwright";

// Run against a local POS web server configured with NEXT_PUBLIC_API_BASE_URL=/api/v1.
const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3197");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const path = "/products/big-lavash.webp";
const photo = "https://media.mazettofood.uz" + path;
const browser = await chromium.launch(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {});
const cases = [
  { width: 1200, height: 750, dpr: 1, requestedWidth: "192" },
  { width: 390, height: 844, dpr: 2, requestedWidth: "384" },
  { width: 320, height: 780, dpr: 3, requestedWidth: "384" },
  { width: 1200, height: 750, dpr: 1, requestedWidth: "256", simulateOldOptimizer: true },
];

try {
  for (const { width, height, dpr, requestedWidth, simulateOldOptimizer } of cases) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
    const page = await context.newPage();
    const requested = [];
    await page.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa", branchId: "qa-branch", employeeId: "qa-employee", roles: ["CASHIER"], permissions: ["*"] },
        tokens: { accessToken: "qa", tokenType: "Bearer" },
      }));
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== base.origin) return route.abort();
      if (url.pathname === "/_next/image") {
        const quality = url.searchParams.get("q");
        requested.push({ quality, width: url.searchParams.get("w"), source: url.searchParams.get("url") });
        if (simulateOldOptimizer && quality === "52") return route.fulfill({ status: 400 });
      }
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();
      let data = [];
      if (url.pathname.endsWith("/cash-register/shift")) data = { id: "qa-shift", status: "OPEN", shiftNumber: 1 };
      if (url.pathname.endsWith("/pos/catalog")) data = {
        branchId: "qa-branch", categories: [{ id: "qa-category", name: "Lavashlar" }],
        products: [{ id: "sample", categoryId: "qa-category", name: "Katta lavash", imageUrl: photo, sellingPrice: "24000", variants: [], modifiers: [] }],
        paymentMethods: [{ code: "CASH", name: "Cash", active: true }], tables: [],
      };
      assert.ok(request.method() === "GET" || url.pathname.endsWith("/devices/heartbeat"));
      return route.fulfill({ json: { success: true, data } });
    });
    await page.goto(new URL("/pos", base).href, { waitUntil: "domcontentloaded" });
    const card = page.getByRole("button", { name: /^Katta lavash,/ });
    const expectedQuality = simulateOldOptimizer ? "75" : "52";
    const img = card.locator("img");
    await img.waitFor({ timeout: 30_000 });
    await page.waitForFunction(({ expectedQuality, requestedWidth }) => {
      const element = document.querySelector('button[aria-label^="Katta lavash,"] img');
      if (!element?.complete || !element.naturalWidth || !element.currentSrc.includes("/_next/image?")) return false;
      const selected = new URL(element.currentSrc);
      return selected.searchParams.get("q") === expectedQuality && selected.searchParams.get("w") === requestedWidth;
    }, { expectedQuality, requestedWidth });
    assert.deepEqual(requested.map(({ quality }) => quality), simulateOldOptimizer ? ["52", "75"] : ["52"]);
    assert.ok(requested.every(({ source }) => source === photo));
    const dimensions = await img.evaluate(image => ({ natural: image.naturalWidth, displayed: image.clientWidth, fit: getComputedStyle(image).objectFit }));
    assert.equal(dimensions.fit, "cover");
    console.log(JSON.stringify({ width, height, dpr, dimensions, requested }));
    await context.close();
  }
} finally {
  await browser.close();
}
