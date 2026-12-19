import assert from "node:assert/strict";
import { chromium } from "playwright";

const web = new URL(process.env.QA_WEB || "http://127.0.0.1:39760");
const pos = new URL(process.env.QA_POS || "http://127.0.0.1:39761");
for (const url of [web, pos]) assert.equal(url.hostname, "127.0.0.1", "Loopback fixture only");
const checkBaseline = process.env.QA_DESIGN_BASELINE === "1";
const branch = { id: "qa", code: "QA", name: "Sinov", acceptsOrders: true };
const category = { id: "qa-cat", code: "LAVASH", name: "Lavashlar", isActive: true, sortOrder: 0, _count: { products: 1, children: 0 } };
const product = { id: "qa-p", code: "QA-P", name: "Sinov lavashi", category, categoryId: category.id, price: 20000, sellingPrice: "20000", variants: [], modifiers: [] };
const user = { id: "qa", email: "qa@example.invalid", roles: ["SUPER_ADMIN"], permissions: ["*"], isGlobalScope: true };
const menu = { products: [product], categories: [category], linked: true, cart: { items: [], total: "0" } };
const browser = await chromium.launch();
const box = (locator) => locator.evaluate((el) => {
  const n = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return { w: n.width, h: n.height, radius: parseFloat(style.borderTopLeftRadius), filter: style.backdropFilter };
});
function control(stats, height, radius, name) {
  if (checkBaseline) return;
  assert.ok(stats.h >= height, JSON.stringify({ name, height, stats }));
  if (radius) assert.equal(stats.radius, radius, name);
}
async function contrast(locator) {
  return locator.evaluate((node) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    const rgb = (value) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].map((v) => v / 255);
    };
    const mix = (front, back) => back.map((c, i) => front[i] * front[3] + c * (1 - front[3]));
    const y = (c) => c.reduce((total, v, i) => total + (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][i], 0);
    const layers = [];
    for (let el = node; el; el = el.parentElement) {
      const bg = rgb(getComputedStyle(el).backgroundColor);
      layers.push(bg);
      if (bg[3] === 1) break;
    }
    const bg = layers.reverse().reduce((base, layer) => mix(layer, base), [1, 1, 1]);
    const fg = mix(rgb(getComputedStyle(node).color), bg);
    return (Math.max(y(fg), y(bg)) + .05) / (Math.min(y(fg), y(bg)) + .05);
  });
}
async function fixture(width, mode, origin, surface) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: mode, isMobile: width < 768, hasTouch: width < 768, serviceWorkers: "block" });
  await ctx.addInitScript(({ user, mode }) => {
    localStorage.setItem("mazetto.customer.splash.seen", "1");
    localStorage.setItem("mazetto.customer.theme", mode);
    localStorage.setItem("mazetto.auth.session", JSON.stringify({ user, tokens: { accessToken: "fixture", refreshToken: "fixture", tokenType: "Bearer" } }));
    localStorage.setItem("mazetto.staff.appearance", mode);
  }, { user, mode });
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (surface === "telegram" && url.hostname === "telegram.org" && url.pathname === "/js/telegram-web-app.js") {
      return route.fulfill({ contentType: "application/javascript", body: 'window.Telegram={WebApp:{initData:"fixture-only",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}' });
    }
    if (url.origin !== origin.origin) return route.abort();
    if (!url.pathname.startsWith("/api/v1/")) return route.continue();
    const path = url.pathname.slice("/api/v1/".length);
    const data = path.endsWith("/mini-app/menu") ? menu
      : path.endsWith("/mini-app/cart/view") ? menu.cart
      : path === "auth/me" ? user
      : path.endsWith("branches") ? [branch]
      : path.endsWith("categories") ? [category]
      : path.endsWith("products") ? [product]
      : [];
    if (req.method() !== "GET" && !path.includes("/mini-app/")) return route.abort();
    return route.fulfill({ json: { success: true, data } });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  return { ctx, page };
}
async function metrics(page, surface, width, mode) {
  return page.evaluate(({ surface, width, mode }) => {
    const p = performance.getEntriesByType("resource").filter((r) => r.name.includes("/_next/static/"));
    const extension = (end) => p.filter((r) => new URL(r.name).pathname.endsWith(end));
    const sum = (rows) => rows.reduce((s, r) => s + r.decodedBodySize, 0);
    const body = getComputedStyle(document.body);
    return { surface, width, mode, pageWidth: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth, scheme: body.colorScheme, css: extension(".css").length, cssBytes: sum(extension(".css")), js: extension(".js").length, jsBytes: sum(extension(".js")) };
  }, { surface, width, mode });
}
try {
  for (const width of process.env.QA_WIDTH ? [Number(process.env.QA_WIDTH)] : [320, 390, 768, 1440]) {
    for (const mode of process.env.QA_MODE ? [process.env.QA_MODE] : ["light", "dark"]) {
      for (const [surface, origin, pathname] of [
        ["web", web, (mode === "light" ? (process.env.QA_UX_UZ_PREFIX ?? "") : "/ru") + "/menu"],
        ["telegram", web, "/telegram"],
        ["admin", pos, "/admin/products/new"],
      ]) {
        if (process.env.QA_SURFACE && process.env.QA_SURFACE !== surface) continue;
        const { page, ctx } = await fixture(width, mode, origin, surface);
        try {
          page.on("console", (consoleMessage) => { if (consoleMessage.type() === "error" && !consoleMessage.text().includes("ERR_FAILED")) console.error(surface, consoleMessage.text()); });
          await page.goto(new URL(pathname, origin).href, { waitUntil: "load" });
          page.on("pageerror", (error) => console.error(surface, error.message));
          let input, inputBox, inputRatio, orderCTA;
          if (surface === "web") {
            input = page.getByRole("searchbox");
            inputRatio = await contrast(input);
            control(inputBox = await box(input), 44, 14, surface);
            const header = await box(page.locator(".mf-topbar"));
            if (!checkBaseline) assert.equal(header.filter, "none");
            assert.equal(await page.locator("html").getAttribute("lang"), mode === "light" ? "uz" : "ru");
          } else if (surface === "telegram") {
            input = page.getByRole("searchbox", { name: "Taom qidirish" });
            const orders = page.getByRole("button", { name: "Buyurtmalar", exact: true });
            if (!checkBaseline) {
              const nav = await orders.evaluate((el) => {
                const rect = el.getBoundingClientRect();
                return { clipped: el.scrollWidth > el.clientWidth + 1, right: rect.right, viewport: document.documentElement.clientWidth };
              });
              assert.ok(!nav.clipped && nav.right <= nav.viewport + 1, JSON.stringify({ width, nav }));
            }
            inputRatio = await contrast(input);
            control(inputBox = await box(input), 44, 14, surface);
            await page.getByRole("button", { name: "Profil", exact: true }).click();
            const dialog = page.getByRole("dialog");
            await dialog.waitFor();
            const close = dialog.getByRole("button", { name: "Profilni yopish" });
            control(await box(close), 44, 0, "telegram modal close");
            await close.click();
            await dialog.waitFor({ state: "hidden" });
            await page.getByRole("button", { name: /^Sinov lavashi 20/ }).click({ position: { x: 12, y: 12 } });
            orderCTA = page.getByRole("button", { name: /Savatga qo‘shish/ });
            control(await box(orderCTA), 48, 14, "telegram product CTA");
          } else {
            input = page.getByRole("spinbutton", { name: "Narx", exact: true });
            inputRatio = await contrast(input);
            control(inputBox = await box(input), width < 768 ? 44 : 32, 14, surface);
            await page.locator("#product-details").getByRole("textbox", { name: "Nomi", exact: true }).fill("Sinov");
            orderCTA = page.getByRole("button", { name: "Saqlash", exact: true });
            control(await box(orderCTA), 48, 14, "admin save button");
          }

          const data = await metrics(page, surface, width, mode);
          const ctaRatio = orderCTA ? await contrast(orderCTA) : null;
          if (!checkBaseline) assert.ok(inputRatio >= 4.5 && (ctaRatio === null || ctaRatio >= 4.5), JSON.stringify({ surface, width, inputRatio, ctaRatio }));
          if (!checkBaseline) {
            const expected = surface === "telegram" ? "light" : mode;
            assert.equal(data.scheme.replace(" only", ""), expected, JSON.stringify(data));
          }
          assert.ok(data.scrollWidth <= data.pageWidth + 1, JSON.stringify(data));
          console.log(JSON.stringify({ ...data, inputRatio, ctaRatio, input: inputBox, cta: orderCTA ? await box(orderCTA) : null }));
        } catch (error) { console.error(surface, (await page.locator("body").innerText()).slice(0,400)); throw error;

        } finally {
          await ctx.close();
        }
      }
    }
  }

} finally {
  await browser.close();
}
