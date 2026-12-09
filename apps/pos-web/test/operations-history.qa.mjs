/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(
  process.env.OPERATIONS_AUDIT_WEB_URL ?? "http://127.0.0.1:3491",
);
assert.equal(base.hostname, "127.0.0.1");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
});
const at = "2026-12-09T02:45:00Z";
const missing = { at: null, actor: null };
const made = {
  at,
  actor: { id: "cashier", name: "Sinov Kassir", kind: "EMPLOYEE" },
};
const cooked = {
  at,
  actor: { id: "cook", name: "Sinov Oshpaz", kind: "ACCOUNT" },
};
const closed = {
  at,
  actor: { id: "manager", name: "Sinov Rahbar", kind: "ACCOUNT" },
};
const rootPerms = [
  "ADMIN_ACCESS",
  "ORDER_VIEW",
  "SHIFT_VIEW_BRANCH",
  "SHIFT_VIEW_OWN",
];
const branch = { id: "branch-a", code: "QA", name: "Sinov filial" };
const order = {
  id: "order-a",
  orderNumber: "QA-1048",
  type: "DELIVERY",
  status: "READY",
  source: "WEB",
  paymentStatus: "PENDING",
  total: "15000",
  subtotal: "15000",
  discountTotal: "0",
  version: 3,
  orderState: "ACCEPTED",
  branch,
  items: [],
  payments: [],
  receipts: [],
  statusHistory: [],
  operations: {},
  createdAt: at,
};
const shift = {
  id: "shift-a",
  status: "OPEN",
  shiftNumber: 2,
  openedAt: at,
  closedAt: null,
  branch,
  orderCount: 4,
  employee: { firstName: "Kassir" },
  openingBalance: "0",
  currentCash: "0",
};
try {
  for (const [width, hasAudit] of [
    [360, true],
    [1440, true],
    [1440, false],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
    });
    try {
      await context.addInitScript(
        (permissions) =>
          localStorage.setItem(
            "mazetto.auth.session",
            JSON.stringify({
              user: {
                id: "qa",
                branchId: "branch-a",
                employeeId: "employee-a",
                roles: ["ADMIN"],
                permissions,
              },
              tokens: { accessToken: "qa-synthetic", tokenType: "Bearer" },
            }),
          ),
        hasAudit ? [...rootPerms, "AUDIT_VIEW", "KITCHEN_VIEW"] : rootPerms,
      );
      const requests = [];
      await context.route("**/api/v1/**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.includes("/operations-history/")) {
          requests.push(path);
          assert.equal(route.request().method(), "GET");
          assert.equal(
            route.request().headers().authorization,
            "Bearer qa-synthetic",
          );
        }
        let data = [];
        if (path.endsWith("/operations-history/orders/order-a"))
          data = {
            type: "DELIVERY",
            milestones: {
              created: made,
              accepted: missing,
              preparing: missing,
              ready: cooked,
              served: missing,
              completed: missing,
            },
            ...(hasAudit
              ? {
                  kitchen: [
                    {
                      event: "HANDOFF",
                      ticket: { ticketNumber: "KT1", revisionNumber: 1 },
                      ...cooked,
                    },
                  ],
                }
              : {}),
          };
        else if (path.endsWith("/operations-history/shifts/shift-a"))
          data = {
            opened: made,
            closed,
            counts: { linked: 4, completed: 3, cancelled: 1, paid: 3 },
            orderCountAtClose: 4,
          };
        else if (path === "/api/v1/orders/order-a") data = order;
        else if (
          path === "/api/v1/shifts" ||
          path === "/api/v1/cash-register/shifts"
        )
          data = [shift];
        else if (path.endsWith("/shift-a")) data = shift;
        else if (path.endsWith("/allowed-actions")) data = { actions: [] };
        return route.fulfill({ json: { success: true, data } });
      });
      const page = await context.newPage();
      await page.goto(new URL("/admin/orders/order-a", base).href);
      await page.getByText("Buyurtma bosqichlari").waitFor();
      await page.getByText("Sinov Kassir", { exact: true }).waitFor();
      assert.ok((await page.getByText("Vaqt qayd etilmagan").count()) >= 2);
      assert.equal(
        await page.getByText(/^So.nggi oshxona topshiruvi$/).count(),
        hasAudit ? 1 : 0,
      );
      assert.equal(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
        true,
      );

      await page.goto(
        new URL("/admin/shifts/history?shiftId=shift-a", base).href,
      );
      await page
        .getByText("Smena va buyurtmalar tarixi", { exact: true })
        .waitFor();
      if (hasAudit) {
        await page.getByText("Sinov Rahbar", { exact: true }).waitFor();
        await page
          .getByText("Jami 4 · Yakunlangan 3 · Bekor 1 · To‘langan 3")
          .waitFor();
      } else {
        await page
          .getByText("Smenadagi buyurtmalar", { exact: true })
          .waitFor();
        assert.equal(
          await page.getByText("Smena auditi", { exact: true }).count(),
          0,
        );
        assert.equal(
          requests.some((path) => path.includes("/operations-history/shifts/")),
          false,
        );
      }
    } finally {
      await context.close();
    }
  }
  console.log(
    "Operations history Chrome QA passed at 360/1440 with administrative and permission-denied shift views.",
  );
} finally {
  await browser.close();
}
