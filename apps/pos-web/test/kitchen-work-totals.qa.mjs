/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3094");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Use an isolated Kitchen QA server");
const item = (id, quantity, extra = {}) => ({
  id, quantity, productName: "Lavash", stationRouting: "KITCHEN", ...extra,
});
const ticket = (id, status, items) => ({
  id, status, items, ticketNumber: id, priority: 0, version: 1,
  createdAt: new Date().toISOString(),
  order: { id, orderNumber: id, branchId: "branch-qa", source: status === "NEW" ? "WEB" : "POS", type: "TAKEAWAY", total: "25000",
    branch: { name: "QA" }, items, paymentStatus: "PAID" },
});
const queue = {
  items: [
    ticket("QA-1", "NEW", [item("line-1", "2"), item("line-2", "3", { variantName: "Katta" })]),
    ticket("QA-2", "COOKING", [item("line-3", "3")]),
    ticket("QA-3", "READY", [item("line-4", "11")]),
    ticket("QA-4", "CANCELLED", [item("line-5", "12")]),
  ],
  hasMore: true,
  limit: 4,
};
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
try {
  for (const width of [360, 1024, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, hasTouch: width < 500 });
    await context.addInitScript(() => {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa-kds", employeeId: "qa-employee", branchId: "branch-qa",
          roles: ["KITCHEN"], permissions: ["KITCHEN_VIEW", "KITCHEN_ACCEPT", "KITCHEN_STATUS_UPDATE"], displayName: "Kitchen QA" },
        tokens: { accessToken: "qa-kitchen", tokenType: "Bearer" },
      }));
    });
    let mode="tickets";
    await context.route("**/api/v1/**", async (route) => {
      const url=new URL(route.request().url());
      if(url.origin!==base.origin)return route.abort();
      const path = url.pathname.replace(/^\/api\/v1/, "");
      if (path.startsWith("/kitchen/")) assert.equal(route.request().method(), "GET", "overview does not write to kitchen");
      if(path==="/kitchen/orders" && mode==="offline")return route.fulfill({status:503,json:{success:false,error:{message:"Sinov ulanish xatosi"}}});
      const data = path === "/kitchen/orders" ? (mode==="empty"?{items:[],hasMore:false,limit:4}:queue) : [];
      await route.fulfill({ json: { success: true, data } });
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(new URL("/kitchen", base).toString(), { waitUntil: "domcontentloaded" });
    await page.locator('section[aria-label="Yangi"]').waitFor({ timeout: 20_000 });
    assert.equal(await page.locator('section[aria-label="Yangi"]').count(), 1);
    assert.equal(await page.locator('section[aria-label="Tayyorlanmoqda"]').count(), 1);
    assert.equal(await page.locator('section[aria-label="Tayyor buyurtmalar"]').count(), 1);
    assert.equal(await page.locator('section[aria-label="Qabul qilindi"]').count(), 0);
    await page.getByRole("button", { name: "Qabul qilish", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: /QA-1.*bekor qilish/ }).count(), 1);
    if (width > 500) {
      await page.getByRole("button", { name: "Tayyor", exact: true }).waitFor();
      await page.getByRole("button", { name: "Topshirish", exact: true }).waitFor();
    }
    const summary = page.locator("summary").filter({ hasText: "Jami tayyorlanadi" });
    await summary.waitFor({ timeout: 20_000 });
    const list = page.getByRole("list", { name: "Tayyorlanadigan taomlar miqdori" });
    assert.equal(await list.isVisible(), false);
    await (width < 500 ? summary.tap() : summary.press("Enter"));
    await list.waitFor();
    assert.equal(await list.getByRole("listitem").count(), 2);
    assert.match(await list.getByRole("listitem").first().innerText(), /Lavash[\s\S]+5 ta/);
    assert.match(await list.getByRole("listitem").last().innerText(), /Katta[\s\S]+3 ta/);
    assert.equal(await page.getByText("Navbatning faqat yuklangan qismi hisoblandi.").isVisible(), true);
    const box = await list.boundingBox();
    const viewportWidth = await page.evaluate(() => document.documentElement.clientWidth);
    assert.ok(box && box.x >= 0 && box.x + box.width <= viewportWidth + 1);
    await page.getByRole("searchbox", { name: "Buyurtma yoki taom qidirish" }).fill("QA-2");
    assert.equal(await list.getByRole("listitem").count(), 1);
    assert.match(await list.innerText(), /3 ta/);
    await page.getByRole("searchbox", { name: "Buyurtma yoki taom qidirish" }).fill("no match");
    assert.equal(await page.getByText(/Tayyorlanadigan taom yo.q\./).isVisible(), true);
    assert.equal(await page.locator('a[href="/kitchen/history"]').filter({visible:true}).count(),1);
    await page.getByRole("searchbox", { name: "Buyurtma yoki taom qidirish" }).fill("");
    mode="offline";
    await page.getByRole("button",{name:"Yangilash",exact:true}).click();
    await page.getByText(/Navbat yangilanmadi · oxirgi holat/).waitFor();
    await page.getByRole("button", { name: "Qabul qilish", exact: true }).waitFor();
    assert.equal(await page.getByText("Navbat bo‘sh",{exact:true}).count(),0);
    mode="empty";
    await page.getByRole("button",{name:"Yangilash",exact:true}).click();
    await page.getByText("Navbat bo‘sh",{exact:true}).waitFor();
    assert.equal(await page.getByText("Navbat bo‘sh",{exact:true}).count(),1);
    mode="offline";
    await page.reload();
    await page.getByText("Navbat yuklanmadi",{exact:true}).waitFor();
    assert.equal(await page.getByText("Navbat bo‘sh",{exact:true}).count(),0);
    assert.deepEqual(pageErrors, []);
    console.log(`Kitchen work totals ${width}px: passed`);
    await context.close();
  }
} finally {
  await browser.close();
}
