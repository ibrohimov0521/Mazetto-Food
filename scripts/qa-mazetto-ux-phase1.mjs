
import assert from "node:assert/strict";
import { chromium } from "playwright";

const web = new URL(process.env.QA_WEB || "http://127.0.0.1:39750");
const pos = new URL(process.env.QA_POS || "http://127.0.0.1:39751");
for (const origin of [web, pos]) assert.equal(origin.hostname, "127.0.0.1", "Local fixture preview only");
const session = { id: "ux-fixture", name: "Sinov", phone: "+998900000001", accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer" };
const location = { latitude: 41.3123, longitude: 69.28, address: "Sinov ko‘chasi 52", source: "map", house: "52", apartment: "", entrance: "", floor: "", landmark: "" };
const address = { id: "qa-address", label: "Sinov uyi", location, updatedAt: "2026-12-18T00:00:00Z" };
const branch = { id: "qa-branch", code: "QA", name: "Sinov filiali", acceptsOrders: true, deliveryEnabled: true, pickupEnabled: true };
const category = { id: "qa-cat", code: "LAVASH", name: "Lavashlar", isActive: true, sortOrder: 0, _count: { products: 1, children: 0 } };
const product = { id: "qa-product", code: "UX_FIXTURE", name: "Sinov lavashi", categoryId: category.id, category, price: "25000", sellingPrice: "25000", isAvailable: true, variants: [{ id: "qa-v", name: "Asosiy", sellingPrice: "25000", isDefault: true }], modifiers: [], bundleItems: [], branchAvailabilities: [] };
const statuses = ["NEW", "PREPARING", "READY", "SERVED", "COMPLETED", "CANCELLED"];
const langStates = [
  ["uz", "DELIVERY", ["Yangi buyurtma", "Tayyorlanmoqda", "Tayyor", "Kuryer yo‘lda", "Yetkazildi", "Bekor qilindi"]],
  ["ru", "DELIVERY", ["Новый заказ", "Готовится", "Готов", "Курьер в пути", "Доставлен", "Отменён"]],
  ["uz", "PICKUP", ["Yangi buyurtma", "Tayyorlanmoqda", "Tayyor", "Topshirildi", "Topshirildi", "Bekor qilindi"]],
  ["ru", "PICKUP", ["Новый заказ", "Готовится", "Готов", "Выдан", "Выдан", "Отменён"]],
].flatMap(([locale, type, labels]) => statuses.map((status, index) => [locale, type, status, labels[index]]));
const browser = await chromium.launch({ headless: true });
function assertContrast(locator, min = 4.5) {
  return locator.evaluate((el) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    const color = (input) => {
      ctx.clearRect(0,0,1,1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = input;
      ctx.fillRect(0,0,1,1);
      return [...ctx.getImageData(0,0,1,1).data];
    };
    const light = ([r,g,b]) => [r,g,b].reduce((sum,x,i) => {
      let y=x/255;
      y=y<=.04045?y/12.92:((y+.055)/1.055)**2.4;
      return sum + y * [.2126,.7152,.0722][i];
    },0);
    const fg = light(color(getComputedStyle(el).color));
    let parent = el, backgrounds = [];
    while (parent) {
      const style = getComputedStyle(parent);
      const stops = style.backgroundImage.match(/rgba?\([^)]+\)/g);
      if (stops) { backgrounds = stops.map((stop) => color(stop)); break; }
      const bg = color(style.backgroundColor);
      if (bg[3] === 255) { backgrounds = [bg]; break; }
      parent = parent.parentElement;
    }
    if (!backgrounds.length) backgrounds = [[255,255,255,255]];
    return Math.min(...backgrounds.map((bg) => {
      const l = light(bg);
      return (Math.max(l,fg)+.05)/(Math.min(l,fg)+.05);
    }));
  }).then((ratio) => {
    assert.ok(ratio >= min, "Computed contrast " + ratio.toFixed(2) + " < " + min);
    return ratio;
  });
}
async function setup(origin, width, isAdmin) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: "block", colorScheme: isAdmin ? "light" : "dark" });
  await ctx.addInitScript(({ isAdmin, session }) => {
    if (isAdmin) {
      localStorage.setItem("mazetto.auth.session", JSON.stringify({ user: { id: "qa", email: "fixture@example.invalid", roles: ["SUPER_ADMIN"], permissions: ["*"], branchId: "qa-branch", isGlobalScope: true }, tokens: { accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer" }}));
    } else {
      localStorage.setItem("mazetto.customer.theme", "dark");
      localStorage.setItem("mazetto.customer.splash.seen", "1");
      localStorage.setItem("mazetto.customer.session", JSON.stringify(session));
    }
  }, { isAdmin, session });
  let orderType = "DELIVERY", orderStatus = "PREPARING", deletes = 0, productPosts = [];
  await ctx.routeWebSocket("**/*", (socket) => socket.close());
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin.origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    const endpoint = url.pathname.slice("/api/v1/".length);
    const json = (data, status = 200) => route.fulfill({ status, json: { success: status === 200, data, ...(status === 200 ? {} : { error: { message: "fixture-capture" } }) } });
    if (endpoint === "menu/products" && req.method() === "POST") {
      productPosts.push(req.postDataJSON());
      return json({}, 400);
    }
    if (endpoint === "customer/me/addresses/qa-address" && req.method() === "DELETE") {
      deletes++;
      return json({ deleted: true });
    }
    const order = { id: "qa-order", status: orderStatus, type: orderType, branch, createdAt: "2026-12-18T00:00:00Z", order: { id: "qa-inner", orderNumber: "QA-1", total: "25000", status: orderStatus, items: [], payments: [] } };
    const rows = {
      "customer/branches": [branch], "customer/auth/refresh": { customer: session, tokens: session },
      "customer/me/addresses": deletes ? [] : [address], "customer/me/dashboard": { ...session, favorites: [], customerOrders: [order] },
      "customer/me/orders": [order], "customer/me/orders/qa-order": order,
      "customer/menu/products": [product], "customer/menu/categories": [category],
      branches: [branch], "menu/categories": [category], "menu/products": [product], "menu/products/qa-product": product,
      "menu/modifiers": [], "dashboard/summary": { todayRevenue: 123456, todayOrdersCount: 7, averageOrderValue: 10000, activeShifts: 1 },
      "reports/sales": { revenue: "123456", orderCount: 7, averageOrderValue: "10000", cancelledOrders: 0, cashSales: "123456", period: { from: "2026-12-18", to: "2026-12-19" }, timeSeries: { grain: "day", data: [] }, topProducts: [], branchBreakdown: [], paymentBreakdown: [], shiftBreakdown: [] },
      "customers/telegram-statistics": { linkedCustomers: 3, totalBotUsers: 3, botUsers: 3, activeBotUsers30Days: 3, blockedBotUsers: 0, unknownBotUserStatus: 0, telegramOrders: 3, recentOrders: 3, recentPaidAmount: "25000", recentStatuses: [], recentStatusesByType: [{ type: "DELIVERY", status: "SERVED", count: 1 }, { type: "DELIVERY", status: "COMPLETED", count: 1 }, { type: "TAKEAWAY", status: "SERVED", count: 1 }] },
    };
    if (endpoint === "auth/me") return json({ id: "qa", email: "fixture@example.invalid", permissions: ["*"], roles: ["SUPER_ADMIN"], isGlobalScope: true });
    if (req.method() !== "GET" && endpoint !== "customer/auth/refresh") return route.abort();
    return json(rows[endpoint] ?? []);
  });
  return { ctx, deletes: () => deletes, productPosts, setOrder: (status, type) => { orderStatus = status; orderType = type; } };
}
const uzPrefix = process.env.QA_UX_UZ_PREFIX ?? "";
const widths = process.env.QA_UX_WIDTH ? [Number(process.env.QA_UX_WIDTH)] : [320,390,768,1440];

try {
  for (const width of widths) {
    const w = await setup(web, width, false);
    const a = await setup(pos, width, true);
    const webPage = await w.ctx.newPage();
    const posPage = await a.ctx.newPage();
    webPage.setDefaultTimeout(10000);
    posPage.setDefaultTimeout(10000);
    posPage.on("pageerror", (error) => console.error("POS fixture page:", error.message));
    webPage.on("pageerror", (error) => console.error("Web fixture page:", error.message));
    const statusRatios = [];
    for (const [locale, type, status, title] of langStates) {
      w.setOrder(status, type);
      await webPage.goto(new URL((locale === "ru" ? "/ru" : uzPrefix) + "/orders/qa-order", web).href, { waitUntil: "domcontentloaded" });
      const card = webPage.locator("[data-order-status] [role=status]");
      await card.locator("strong").waitFor();
      assert.equal(await card.locator("strong").textContent(), title);
      statusRatios.push(await assertContrast(card.locator("strong")), await assertContrast(card.locator("p")));
    }
    await webPage.goto(new URL(uzPrefix + "/profile", web).href, { waitUntil: "domcontentloaded" });
    const remove = webPage.getByRole("button", { name: "Sinov uyi manzilini o‘chirish" });
    await remove.waitFor();
    const target = await remove.boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44);
    const edit = webPage.getByRole("button", { name: /Manzil qo.shish yoki o.zgartirish/i });
    const editBox = await edit.boundingBox();
    assert.ok(editBox.width >= 44 && editBox.height >= 44);
    await remove.click();
    const dialog = webPage.getByRole("dialog");
    await dialog.getByText(/Sinov uyi/).waitFor();
    await dialog.getByRole("button", { name: "Bekor qilish" }).click();
    assert.equal(w.deletes(), 0);
    await remove.click();
    await dialog.getByRole("button", { name: "O'chirish", exact: true }).click();
    await remove.waitFor({ state: "hidden" });
    assert.equal(w.deletes(), 1);

    await webPage.goto(new URL(uzPrefix + "/menu", web).href, { waitUntil: "domcontentloaded" });
    const count = webPage.locator("[data-category-id] h2").filter({ hasText: "Lavashlar" }).locator(".tabular-nums");
    await count.waitFor();
    const countRatio = await assertContrast(count);

    await posPage.goto(new URL("/admin/dashboard", pos).href, { waitUntil: "domcontentloaded" });
    const revenue = posPage.getByText("Tushum", { exact: true }).first().locator("..").locator(".tabular-nums");
    await revenue.waitFor();
    const revenueRatio = await assertContrast(revenue);
    assert.equal(await revenue.evaluate((node) => getComputedStyle(node).textAlign), "end");

    await posPage.goto(new URL("/admin/telegram", pos).href, { waitUntil: "domcontentloaded" });
    for (const status of ["Kuryer yo‘lda", "Yetkazildi", "Topshirildi"]) {
      const cell = posPage.getByText(status, { exact: true });
      await cell.waitFor();
      assert.match(await cell.locator("..").textContent(), /1 ta/);
    }

    await posPage.goto(new URL("/admin/products/new", pos).href, { waitUntil: "domcontentloaded" });
    const nav = posPage.getByRole("navigation", { name: "Mahsulot formasi bo‘limlari" });
    const addons = nav.getByRole("link", { name: "Qo‘shimchalar", exact: true });
    await addons.waitFor().catch(async (error) => { console.error((await posPage.locator("body").innerText()).slice(0, 850)); throw error; });
    const adequate = await addons.evaluate((node) => node.scrollWidth <= node.clientWidth);
    assert.ok(adequate, "Content-width product editor navigation");
    await addons.click();
    assert.ok(await addons.evaluate((node) => {
      const b = node.getBoundingClientRect(), p = node.parentElement.getBoundingClientRect();
      return b.left >= p.left - 1 && b.right <= p.right + 1;
    }));
    const price = posPage.getByRole("spinbutton", { name: "Narx", exact: true });
    assert.equal(await price.inputValue(), "");
    await posPage.locator("#product-details").getByRole("textbox", { name: "Nomi", exact: true }).fill("Sinovdagi yangi taom");
    const save = posPage.getByRole("button", { name: "Saqlash", exact: true });
    await save.click();
    assert.equal(a.productPosts.length, 0);
    await price.fill("0");
    await save.click();
    await posPage.getByText("0 so‘m narxini bepul mahsulot sifatida tasdiqlang.", { exact: true }).waitFor();
    assert.equal(a.productPosts.length, 0);
    await posPage.getByRole("checkbox", { name: /bepul berilishini tasdiqlayman/ }).check();
    const request = posPage.waitForRequest((req) => req.method() === "POST" && req.url().endsWith("/menu/products"));
    await save.click();
    await request;
    assert.equal(a.productPosts.at(-1)?.confirmFreePrice, true);
    assert.equal(a.productPosts.at(-1)?.variants[0]?.price, 0);
    console.log("PASS phase-1 browser, UZ/RU, width=" + width + ", status-min=" + Math.min(...statusRatios).toFixed(2) + ", menu=" + countRatio.toFixed(2) + ", revenue=" + revenueRatio.toFixed(2));
    await w.ctx.close();
    await a.ctx.close();
  }
} finally {
  await browser.close();
}
