import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = process.env.POS_WEB_URL ?? "http://127.0.0.1:3001";
const shift = {
  id: "qa-shift-47",
  shiftNumber: 47,
  status: "CLOSED",
  branch: { id: "qa-branch", code: "SERGELI", name: "MAZETTO Sergeli" },
  employee: { id: "qa-cashier", firstName: "Aziza" },
  openedAt: "2026-12-15T06:00:00Z",
  closedAt: "2026-12-15T16:00:00Z",
  openingBalance: "0",
  salesTotal: "0",
  cashTotal: "0",
  orderCount: 1,
  expectedCash: "0",
  closingBalance: "0",
  cashDifference: "0",
};
const event = (type, at, name, extra = {}) => ({
  id: type,
  type,
  at,
  actor: name ? { id: name, name } : null,
  orderId: null,
  orderNumber: null,
  amount: null,
  ...extra,
});
const newest = [
  event("SHIFT_CLOSED", shift.closedAt, "Rustam Rahbar"),
  event("ORDER_CANCELLED", "2026-12-15T07:02:03Z", "Dilshod", {
    orderId: "qa-order",
    orderNumber: "63",
    amount: "-20000",
  }),
  event("PAYMENT_ADDED", "2026-12-15T07:01:03Z", "Aziza", {
    orderId: "qa-order",
    orderNumber: "#63",
    amount: "20000",
  }),
  event("REFUND", "2026-12-15T07:00:59Z", "Aziza", {
    orderId: "qa-order",
    orderNumber: "63",
    moneyAmount: "20000",
  }),
];
const older = [
  event("ORDER_ADDED", "2026-12-15T07:00:03Z", null, {
    orderId: "qa-order",
    orderNumber: "63",
  }),
  event("SHIFT_OPENED", shift.openedAt, "Aziza Kassir"),
];

const browser = await chromium.launch();
try {
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    const timelineCalls = [];
    await page.addInitScript(() => {
      localStorage.setItem(
        "mazetto.auth.session",
        JSON.stringify({
          user: {
            id: "qa-admin",
            firstName: "Admin",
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
    await page.route("**/api/v1/**", (route) => {
      const u = new URL(route.request().url());
      let data = [];
      if (u.pathname.endsWith("/shifts")) data = [shift];
      if (u.pathname.endsWith("/transactions")) data = { items: [], total: 0 };
      if (u.pathname.endsWith("/timeline")) {
        const cursor = u.searchParams.get("before");
        timelineCalls.push(cursor);
        data = {
          shiftId: shift.id,
          events: cursor ? older : newest,
          hasMore: !cursor,
          nextCursor: cursor ? null : "older/cursor?encoded",
          lifecycle: {
            opened: {
              at: shift.openedAt,
              actor: { id: "qa-cashier", name: "Aziza Kassir" },
            },
            closed: {
              at: shift.closedAt,
              actor: { id: "qa-manager", name: "Rustam Rahbar" },
            },
          },
        };
      }
      return route.fulfill({ json: { success: true, data } });
    });
    await page.goto(`${origin}/admin/shifts`);
    const open = page.getByRole("button", { name: "#47 smenani ochish" });
    await open.waitFor();
    assert.deepEqual(timelineCalls, [], "list must not fetch timelines");
    await open.click();
    const dialog = page.getByRole("dialog", { name: "#47 smena" });
    await dialog.getByText("Smena o‘zgarishlari", { exact: true }).waitFor();
    await dialog.getByText("Smena yopildi", { exact: true }).waitFor();
    await dialog.getByText(/21:00:00.*Rustam Rahbar/).waitFor();
    await dialog.getByText(/Aziza Kassir.*11:00:00/).waitFor();
    await dialog.getByText(/Rustam Rahbar.*21:00:00/).waitFor();
    const list = dialog.getByRole("list", { name: "Smena tarixi" });
    assert.equal(
      await list
        .getByRole("link", { name: "#63", exact: true })
        .first()
        .getAttribute("href"),
      "/admin/orders/qa-order",
    );
    await list.getByText(/Savdoga: \+20[\s,.]*000/).waitFor();
    await list.getByText(/Savdoga: −20[\s,.]*000/).waitFor();
    await list.getByText(/Qaytarim: 20[\s,.]*000/).waitFor();
    assert.equal(
      await list.getByText(/Savdoga:/).count(),
      2,
      "refund must not repeat the cancellation as a gross-sales debit",
    );
    assert.equal(
      await dialog
        .getByRole("link", { name: "Smena tarkibi va buyurtmalari" })
        .getAttribute("href"),
      "/admin/shifts/history?shiftId=qa-shift-47",
    );
    await dialog.getByRole("button", { name: "Eskiroq yozuvlar" }).click();
    await list.getByText("Smena ochildi", { exact: true }).waitFor();
    await list.getByText(/11:00:00.*Aziza Kassir/).waitFor();
    await list.getByText(/Kim bajargani qayd etilmagan/).waitFor();
    assert.equal(await list.getByText(/Savdoga:/).count(), 0);
    assert.deepEqual(timelineCalls, [null, "older/cursor?encoded"]);
    await dialog.getByRole("button", { name: "Yangiroq yozuvlar" }).click();
    await list.getByText("Smena yopildi", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Tarixni yangilash" }).click();
    await list.getByText("Smena yopildi", { exact: true }).waitFor();
    assert.deepEqual(timelineCalls, [null, "older/cursor?encoded", null, null]);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await page.close();
    console.log(`admin shift timeline ${width}px: passed`);
  }
} finally {
  await browser.close();
}
