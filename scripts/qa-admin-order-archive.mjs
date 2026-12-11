import assert from "node:assert/strict";
import { chromium } from "playwright";

const baseUrl = "http://127.0.0.1:3913";
const browser = await chromium.launch({ headless: true, channel: process.env.QA_CHROMIUM_CHANNEL });
try {
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    const orders = ["COMPLETED", "CANCELLED", "PREPARING"].map(
      (status, index) => ({
        id: `qa-order-${index}`,
        orderNumber: `QA-${index}`,
        status,
        type: "TAKEAWAY",
        source: "POS",
        paymentStatus: index === 0 ? "PAID" : "PENDING",
        createdAt: "2026-12-11T12:00:00Z",
        total: "10000",
      }),
    );
    const archived = new Set();
    const requests = [];
    let failNext = true;
    await page.addInitScript(() => {
      localStorage.setItem(
        "mazetto.auth.session",
        JSON.stringify({
          user: {
            id: "qa-owner",
            roles: ["SUPER_ADMIN"],
            permissions: ["*"],
            isGlobalScope: true,
          },
          tokens: {
            accessToken: "qa",
            refreshToken: "qa",
            tokenType: "Bearer",
          },
        }),
      );
    });
    await page.route("**/api/v1/**", async (route) => {
      const url = new URL(route.request().url());
      const json = (data) =>
        route.fulfill({ status: 200, json: { success: true, data } });
      if (url.pathname.endsWith("/orders/bulk/archive")) {
        const body = route.request().postDataJSON();
        requests.push(body);
        if (failNext) {
          failNext = false;
          return route.fulfill({
            status: 409,
            json: { message: "Qayta urinib ko‘ring." },
          });
        }
        body.orderIds.forEach((id) =>
          body.archived ? archived.add(id) : archived.delete(id),
        );
        return json({ updatedCount: body.orderIds.length });
      }
      if (url.pathname.endsWith("/orders")) {
        const mode = url.searchParams.get("adminArchive");
        return json(
          orders.filter(({ id }) => (mode === "archived") === archived.has(id)),
        );
      }
      return json([]);
    });
    await page.goto(`${baseUrl}/admin/orders`, {
      waitUntil: "domcontentloaded",
    });
    const checkbox = (index) =>
      page.getByRole("checkbox", { name: `QA-${index} buyurtmani tanlash` });
    const apply = page.getByRole("button", {
      name: "Tanlanganlarni arxivlash",
    });
    await checkbox(2).check();
    assert.ok(await apply.isDisabled());
    await checkbox(2).uncheck();
    await checkbox(0).check();
    await checkbox(1).check();
    await apply.click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: "Arxivlash", exact: true })
      .click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(archived.size, 0);
    await dialog
      .getByRole("button", { name: "Arxivlash", exact: true })
      .click();
    await checkbox(0).waitFor({ state: "hidden" });
    assert.equal(archived.size, 2);
    assert.ok(await checkbox(2).isVisible());
    await page.getByRole("button", { name: "Arxiv", exact: true }).click();
    await checkbox(0).check();
    await checkbox(1).check();
    await page
      .getByRole("button", { name: "Arxivdan qaytarish", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Qaytarish", exact: true })
      .click();
    await checkbox(0).waitFor({ state: "hidden" });
    assert.equal(archived.size, 0);
    await page
      .getByRole("button", { name: "Asosiy ro‘yxat", exact: true })
      .click();
    await checkbox(1).waitFor({ state: "visible" });
    assert.equal(requests.length, 3);
    assert.deepEqual(requests[2], {
      orderIds: ["qa-order-0", "qa-order-1"],
      archived: false,
    });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    console.log(`Admin order archive/restore: ${width}px passed (mock API).`);
    await page.close();
  }
} finally {
  await browser.close();
}
