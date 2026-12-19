import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.QA_BASE || "http://127.0.0.1:4820");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Use a local POS preview");


const staffRole = { id: "staff-role-1", code: "CASHIER", name: "Kassir", isBranchScoped: true };
const branch = {
  id: "fixture-branch", name: "Sinov filiali", code: "QA",
  address: "Namuna manzili", isActive: true, isOpen: true, acceptsOrders: true,
  deliveryEnabled: true, pickupEnabled: true, workingHours: [],
};
const date = "2026-12-01T12:00:00Z";
const mockRows = {
  staff: Array.from({ length: 3 }, (_, n) => ({
    id: `staff-${n}`, displayName: `Sinov xodimi ${n + 1}`, email: `staff${n}@example.invalid`,
    isActive: n !== 1, createdAt: date, roles: [staffRole],
    employee: { id: `emp-${n}`, branchId: branch.id, employeeCode: `QA${n}`, status: "ACTIVE", branch },
  })),
  customers: Array.from({ length: 50 }, (_, n) => ({
    id: `customer-${n}`, name: `Sinov mijozi ${n + 1}`, phone: "+998900001234",
    telegramUserId: n % 2 ? "42" : null, bonusBalance: "12500", createdAt: date, _count: { customerOrders: n % 2, favorites: 0 },
  })),
  roles: [
    { ...staffRole, isSystem: true, description: "Sinov tavsifi", permissions: [] },
    { id: "custom-role", code: "FIXTURE", name: "Sinov roli", isSystem: false, isBranchScoped: false, description: "Sinov tavsifi", permissions: [] },
  ],
  branches: [branch],
  suppliers: [
    { id: "supplier-1", name: "Sinov yetkazuvchi", phone: "+998900009999", branchId: null, address: "Namuna ombori", isActive: true },
  ],
};
const routes = [
  ["staff", "Sinov xodimi 1"],
  ["customers", "Sinov mijozi 1"],
  ["roles", "Kassir"],
  ["branches", "Sinov filiali"],
  ["suppliers", "Sinov yetkazuvchi"],
];

const widths = process.env.QA_DIRECTORY_WIDTH ? [Number(process.env.QA_DIRECTORY_WIDTH)] : [360, 390];
const only = process.env.QA_DIRECTORY_ROUTE;
for (const width of widths) {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {}),
    args: [
      "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
      ...(process.env.QA_CHROMIUM ? ["--single-process"] : []),
    ],
  });
  try {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    await context.addInitScript(() => {
      globalThis.localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user: {
          id: "qa-admin",
          email: "qa@example.invalid",
          isGlobalScope: true,
          roles: ["SUPER_ADMIN"],
          permissions: ["*"],
        },
        tokens: { accessToken: "fixture-only", tokenType: "Bearer" },
      }));
    });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== base.origin) return route.abort();
      if (!url.pathname.startsWith("/api/v1/")) return route.continue();

      const endpoint = url.pathname.slice("/api/v1/".length);
      if (route.request().method() !== "GET") {
        const allowed = /^auth\/refresh$|log|heartbeat|monitoring|telemetry|diagnostic/.test(endpoint);
        assert.ok(allowed, `Unexpected request: ${route.request().method()} ${url.pathname}`);
        return route.fulfill({ status: 200, json: { success: true, data: {} } });
      }
      let data = mockRows[endpoint] ?? [];
      if (endpoint === "staff/directory/options") {
        data = { branches: mockRows.branches, roles: [staffRole] };
      } else if (endpoint === "staff/directory") {
        const oldest = { ...mockRows.staff[0], id: "staff-201", displayName: "Eng eski xodim", phone: "+998991234567", email: "oldest@example.invalid", isActive: false };
        const filler = Array.from({ length: 197 }, (_, index) => ({
          ...mockRows.staff[0], id: "staff-filler-" + index, displayName: "Namuna xodim " + index,
        }));
        const search = url.searchParams.get("search")?.toLowerCase();
        const status = url.searchParams.get("status");
        const branchId = url.searchParams.get("branchId");
        const roleCode = url.searchParams.get("roleCode");
        const offset = Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        const matches = [...mockRows.staff, ...filler, oldest].filter((row) =>
          (!search || [row.displayName, row.email].some((value) => value.toLowerCase().includes(search))
            || (row.phone && /^[+\d(). -]+$/.test(search) && row.phone.includes(search.replace(/\D/g, ""))))
          && (!status || (status === "ACTIVE") === row.isActive)
          && (!branchId || row.employee.branchId === branchId)
          && (!roleCode || row.roles.some((role) => role.code === roleCode)),
        );
        data = { items: matches.slice(offset, offset + limit), hasMore: matches.length > offset + limit };
      } else if (endpoint === "customers/statistics") {
        data = { customers: 101, onlineOrders: 12, bonusLiability: "9000" };
      } else if (endpoint === "customers/directory") {
        const page2 = { ...mockRows.customers[0], id: "page2", phone: "+998901234567", name: "Ikkinchi sahifadagi mijoz", telegramUserId: "qa" };
        const search = url.searchParams.get("search")?.toLowerCase();
        const channel = url.searchParams.get("channel");
        const matches = [...mockRows.customers, page2].filter((row) =>
          (!search || [row.name, row.phone].some((value) => value.toLowerCase().includes(search)))
          && (!channel || (channel === "TELEGRAM") === Boolean(row.telegramUserId)),
        );
        const offset = Number(url.searchParams.get("offset"));
        data = { items: matches.slice(offset, offset + 50), hasMore: matches.length > offset + 50 };
      }
      return route.fulfill({ status: 200, json: { success: true, data } });
    });
    for (const [route, first] of routes) {
      if (only && route !== only) continue;
      const page = await context.newPage();
      await page.goto(new URL(`/admin/${route}`, base).toString(), { waitUntil: "domcontentloaded" });
      const name = page.getByText(first, { exact: true }).and(page.locator(":visible")).first();
      await name.waitFor({ state: "visible", timeout: 30_000 });
      const box = await name.boundingBox();
      assert.ok(box && box.y + box.height < 650, `${route}: first row below fold at ${width}`);
      assert.equal(await page.locator("html").evaluate((el) => el.scrollWidth), width, `${route}: horizontal overflow`);
      if (route === "staff") {
        const link = page.getByRole("link", { name: "Sinov xodimi 1 yozuvini ochish" }).last();
        assert.equal(await link.getAttribute("href"), "/admin/staff/staff-0");
        const target = await link.boundingBox();
        assert.ok(target.width >= 44 && target.height >= 44, "staff open target must be at least 44px");
        await page.getByText("Filtrlar", { exact: true }).click();
        await page.getByRole("combobox", { name: "Holat", exact: true }).click();
        await page.getByRole("option", { name: "Bloklangan", exact: true }).click();
        await page.getByText("Sinov xodimi 2", { exact: true }).and(page.locator(":visible")).first().waitFor();
        assert.equal(await name.isVisible(), false);
        await page.getByRole("combobox", { name: "Holat", exact: true }).click();
        await page.getByRole("option", { name: "Barcha holatlar", exact: true }).click();
        await page.getByText("Sinov xodimi 1", { exact: true }).and(page.locator(":visible")).first().waitFor();
        const nextPage = page.getByRole("button", { name: /Keyingi/ });
        assert.ok(await nextPage.isEnabled());
        const pageTwo = page.waitForRequest((requested) =>
          new URL(requested.url()).pathname.endsWith("/staff/directory")
          && new URL(requested.url()).searchParams.get("offset") === "50",
        );
        await nextPage.click();
        await pageTwo;
        const search = page.getByRole("searchbox", { name: "Xodimlarni qidirish" });
        const oldest = page.getByText("Eng eski xodim", { exact: true }).and(page.locator(":visible")).first();
        for (const value of ["Eng eski", "+998 (99) 123-45-67"]) {
          const request = page.waitForRequest((requested) =>
            new URL(requested.url()).pathname.endsWith("/staff/directory")
            && new URL(requested.url()).searchParams.get("search") === value
            && new URL(requested.url()).searchParams.get("offset") === "0",
          );
          await search.fill(value);
          await request;
          await oldest.waitFor();
          assert.equal(await page.getByRole("button", { name: /Keyingi/ }).isEnabled(), false);
        }
        const request = page.waitForRequest((requested) => {
          const params = new URL(requested.url()).searchParams;
          return params.get("roleCode") === "CASHIER" && params.get("branchId") === branch.id && params.get("offset") === "0";
        });
        await page.getByRole("combobox", { name: "Rol", exact: true }).click();
        await page.getByRole("option", { name: "Kassir", exact: true }).click();
        await page.getByRole("combobox", { name: "Filial", exact: true }).click();
        await page.getByRole("option", { name: branch.name, exact: true }).click();
        await request;
        await oldest.waitFor();
      } else if (route === "customers") {
        const open = page.getByRole("button", { name: "Sinov mijozi 1 kartasini ochish" }).last();
        const target = await open.boundingBox();
        assert.ok(target.width >= 44 && target.height >= 44, "customer open target must be at least 44px");
        assert.equal(await page.getByText("+998900001234", { exact: true }).count(), 0);
        await open.click();
        await page.getByRole("dialog").getByText("+998900001234", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        const search = page.getByRole("searchbox", { name: "Mijozlar bazasidan qidirish" });
        const match = page.getByText("Ikkinchi sahifadagi mijoz", { exact: true }).and(page.locator(":visible")).first();
        assert.equal(await match.count(), 0);
        await search.fill("Ikkinchi");
        await match.waitFor();
        assert.equal(await page.getByRole("button", { name: /Keyingi/ }).isEnabled(), false);
        await search.fill("+998901234567");
        await page.waitForResponse((response) => new URL(response.url()).searchParams.get("search") === "+998901234567");
        await match.waitFor();
        await page.getByText("Kanal filtri", { exact: true }).click();
        await page.getByRole("combobox", { name: "Kanal", exact: true }).click();
        await page.getByRole("option", { name: "Sayt", exact: true }).click();
        await page.getByText("Mijoz topilmadi", { exact: true }).waitFor();
        await page.getByRole("combobox", { name: "Kanal", exact: true }).click();
        await page.getByRole("option", { name: "Telegram", exact: true }).click();
        await match.waitFor();
        await page.getByRole("button", { name: "Tozalash", exact: true }).click();
        await name.waitFor();
        const next = page.getByRole("button", { name: /Keyingi/ });
        await next.click();
        await match.waitFor();
      } else if (route === "roles") {
        await page.locator("summary").filter({ hasText: "Sinov roli" }).click();
        await page.getByRole("button", { name: "Tahrirlash", exact: true }).click();
        await page.getByRole("dialog").getByText("Sinov roli", { exact: false }).first().waitFor();
      } else if (route === "branches") {
        await page.getByRole("button", { name: "Sinov filiali — ish vaqti" }).last().click();
        await page.getByRole("dialog").waitFor();
      } else {
        await page.getByRole("button", { name: "Sinov yetkazuvchi — ma'lumotlar" }).last().click();
        await page.getByRole("dialog").getByText("Namuna ombori", { exact: true }).waitFor();
      }
      console.log(`PASS ${route} @ ${width}px, first row y=${Math.round(box.y)}`);
      await page.close();
    }
    await context.close();
  } finally {
    await browser.close();
  }
}
