import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.QA_POS ?? "http://127.0.0.1:39768");
assert.equal(origin.hostname, "127.0.0.1", "Isolated loopback only");
const browser = await chromium.launch();
const category = { id: "qa-cat", code: "LAVASH", name: "Sinov", isActive: true, sortOrder: 0, _count: { products: 1, children: 0 } };
const product = { id: "qa-product", name: "Sinov lavashi", code: "QA-P", sellingPrice: "24000", category, categoryId: category.id, variants: [], isAvailable: true, catalogVisibility: "CANONICAL" };
const branch = { id: "qa-branch", code: "QA", name: "Sinov filiali" };
const order = {
  id: "qa-order", orderNumber: "QA-101", source: "POS", type: "TAKEAWAY", status: "PREPARING", orderState: "ACCEPTED",
  paymentStatus: "UNPAID", version: 1, subtotal: "24000", discountTotal: "0", deliveryFeeTotal: "0", total: "24000", createdAt: "2026-12-19T08:00:00Z", branch,
};
const orders = [order, { ...order, id: "qa-completed", orderNumber: "QA-102", status: "COMPLETED", orderState: "COMPLETED", paymentStatus: "PAID" }];
const archivedOrders = [
  { ...orders[1], id: "qa-shift-archive", orderNumber: "QA-103", adminArchivedByShiftId: "qa-shift" },
  { ...orders[1], id: "qa-normal-archive", orderNumber: "QA-104" },
];
const slide = { id: "qa-hero", title: "Sinov slaydi", imageUrl: new URL("/qa-artwork/desktop.webp", origin).href, mobileImageUrl: new URL("/qa-artwork/mobile.webp", origin).href, sortOrder: 0, isActive: true };

async function noOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), "No document horizontal overflow");
}

try {
  for (const width of [320, 390, 768, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768 });
    try {
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: { id: "qa-admin", email: "qa@example.invalid", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true },
        tokens: { accessToken: "qa", refreshToken: "qa", tokenType: "Bearer" },
      })));
      const mutations = [];
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin.origin) return route.abort();
        if (url.pathname.startsWith("/qa-artwork/")) return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#00575a"/></svg>' });
        if (!url.pathname.startsWith("/api/v1/")) return route.continue();
        const key = url.pathname.slice("/api/v1/".length);
        if (key === "devices/heartbeat") return route.fulfill({ json: { success: true, data: {} } });
        if (request.method() !== "GET") {
          mutations.push({ key, method: request.method(), data: request.postDataJSON() });
          const data = key === "orders/bulk/status" ? { requested: 1, updatedCount: 1, failedCount: 0, failed: [] }
            : key === "orders/bulk/archive" ? { updatedCount: 1 } : {};
          return route.fulfill({ json: { success: true, data } });
        }
        const data = ({
          "homepage/hero-slides": [slide], "homepage/promotions": [], "homepage/sections": { sections: { recommended: [product.id] }, products: [product], categories: [category] },
          "menu/categories": [category], "menu/products": [product], branches: [branch],
          orders: url.searchParams.get("adminArchive") === "archived" ? archivedOrders : orders,
        })[key] ?? [];
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      page.on("pageerror", (error) => console.error(error.message));
      await page.goto(new URL("/admin/homepage", origin).href);
      const tabs = page.getByRole("tablist", { name: "Bosh sahifa bo'limlari" });
      const names = ["Slaydlar", "Aksiyalar", "Tartib"];
      for (const name of names) await tabs.getByRole("tab", { name, exact: true }).waitFor({ timeout: 10000 }).catch(async (error) => { console.error((await page.locator("body").innerText()).slice(0,1200)); throw error; });
      assert.ok(await tabs.evaluate((el) => {
        const bar = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && Array.from(el.querySelectorAll('[role="tab"]')).every((button) => {
          const bounds = button.getBoundingClientRect();
          return bounds.left >= bar.left && bounds.right <= bar.right;
        });
      }), "All three tabs fit at once");
      const dialog = page.getByRole("dialog");
      await page.getByRole("button", { name: "Sinov slaydi — tahrirlash", exact: true }).click();
      const desktopArtwork = dialog.locator('[data-homepage-preview="desktop"] img');
      await desktopArtwork.waitFor();
      assert.equal(await desktopArtwork.getAttribute("src"), slide.imageUrl);
      await dialog.getByRole("button", { name: "Telefon", exact: true }).click();
      const phoneArtwork = dialog.locator('[data-homepage-preview="mobile"] img');
      await phoneArtwork.waitFor();
      assert.equal(await phoneArtwork.getAttribute("src"), slide.mobileImageUrl);
      await dialog.getByRole("button", { name: "Bekor qilish", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await tabs.getByRole("tab", { name: "Aksiyalar", exact: true }).click();
      await page.getByRole("button", { name: "Yangi aksiya", exact: true }).click();
      await dialog.getByRole("textbox", { name: /Sarlavha/ }).fill("Saqlanmagan chegirma");
      const desktop = dialog.locator('[data-homepage-preview="desktop"]');
      await desktop.getByText("Saqlanmagan chegirma", { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Telefon", exact: true }).click();
      const phone = dialog.locator('[data-homepage-preview="mobile"]');
      await phone.getByText("Saqlanmagan chegirma", { exact: true }).waitFor();
      assert.equal(mutations.length, 0, JSON.stringify(mutations));
      await noOverflow(page);
      await dialog.getByRole("button", { name: "Bekor qilish", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      await page.getByRole("tab", { name: "Tartib", exact: true }).click();
      await page.getByRole("button", { name: "Kompyuter", exact: true }).click({ timeout: 6000 }).catch(async (error) => { console.error(await page.locator("body").innerText()); throw error; });
      await page.getByRole("list", { name: "Kompyuterdagi tartib" }).getByText("1. Sinov lavashi").waitFor();
      await page.getByRole("button", { name: "Telefon", exact: true }).click();
      await page.getByRole("list", { name: "Telefondagi tartib" }).getByText("1. Sinov lavashi").waitFor();

      await page.goto(new URL("/admin/products", origin).href);
      await page.locator("span:visible").filter({ hasText: /^Menyuda$/ }).first().waitFor();
      const permanent = page.getByRole("button", { name: /Butunlay o.chirish/i });
      assert.equal(await permanent.count(), 0);
      await page.getByRole("button", { name: /Sinov lavashi [—-] (boshqa )?amallar/ }).click();
      await dialog.getByRole("region", { name: "Menyudagi holat" }).getByRole("button", { name: "Menyudan olish" }).waitFor();
      await dialog.getByRole("region", { name: "Qaytarib bo‘lmaydigan amal" }).getByRole("button", { name: /Butunlay o.chirish/i }).click();
      await dialog.getByRole("heading", { name: /Sinov lavashi butunlay o.chirilsinmi/i }).waitFor();
      await dialog.getByRole("button", { name: "Bekor qilish" }).click();
      assert.equal(mutations.length, 0, "Cancelling named permanent deletion never writes");

      async function pickOrder(number, checked = true) {
        const row = width < 768 ? page.getByRole("list", { name: "Buyurtmalar ro‘yxati" }).getByRole("listitem").filter({ hasText: number })
          : page.getByRole("row").filter({ hasText: number });
        await row.getByRole("checkbox").setChecked(checked);
      }
      await page.goto(new URL("/admin/orders", origin).href);
      await pickOrder("QA-101");
      const command = page.getByRole("combobox", { name: "Tanlangan buyurtmalar uchun ommaviy amal" });
      assert.equal(await command.evaluate((el) => el.getAttribute("aria-label")), "Tanlangan buyurtmalar uchun ommaviy amal");
      await command.getByText("Amalni tanlang", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: /buyurtmani bekor qilish/ }).count(), 0);
      await page.getByText(/to‘lovi yakunlanmagan buyurtma arxivlanmaydi/).waitFor();
      await command.click();
      assert.equal(await page.getByRole("option", { name: "Arxivlash", exact: true }).getAttribute("aria-disabled"), "true");
      await page.getByRole("option", { name: "Bekor qilish", exact: true }).click();
      const cancelOrder = page.getByRole("button", { name: "1 ta buyurtmani bekor qilish", exact: true });
      await cancelOrder.waitFor();
      await pickOrder("QA-102");
      await command.getByText("Amalni tanlang", { exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: /buyurtmani bekor qilish/ }).count(), 0);
      await pickOrder("QA-102", false);
      await command.click();
      await page.getByRole("option", { name: "Bekor qilish", exact: true }).click();
      await cancelOrder.click();
      await dialog.getByRole("heading", { name: "1 ta buyurtmani bekor qilish", exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Ortga" }).click();
      assert.equal(mutations.length, 0, JSON.stringify(mutations));
      await cancelOrder.click();
      await dialog.getByRole("button", { name: "1 ta buyurtmani bekor qilish", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(mutations.length, 1);
      assert.equal(mutations[0].key, "orders/bulk/status");
      assert.deepEqual(mutations[0].data.orderIds, ["qa-order"]);
      assert.equal(mutations[0].data.status, "CANCELLED");
      await noOverflow(page);

      await page.goto(new URL("/admin/orders?archive=1", origin).href);
      await pickOrder("QA-103");
      await page.getByText(/smenasini arxivdan qaytaring/).waitFor();
      await command.click();
      assert.equal(await page.getByRole("option", { name: "Arxivdan qaytarish", exact: true }).getAttribute("aria-disabled"), "true");
      await page.keyboard.press("Escape");
      await pickOrder("QA-104");
      await command.click();
      await page.getByRole("option", { name: "Arxivdan qaytarish", exact: true }).click();
      await page.getByRole("button", { name: "1 ta buyurtmani arxivdan qaytarish", exact: true }).click();
      await dialog.getByRole("button", { name: "1 ta buyurtmani arxivdan qaytarish", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(mutations[1], { key: "orders/bulk/archive", method: "PATCH", data: { orderIds: ["qa-normal-archive"], archived: false } });
      console.log("PASS: homepage, catalog and order/archive actions at " + width + "px");
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
