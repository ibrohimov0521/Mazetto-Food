/* global document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3307").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this fixture only against the local customer app.");

const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
const cart = {
  total: "110000.00",
  items: [{
    id: "line-1", productId: "product-1", name: "Sinov Lavash", variant: "Katta", quantity: 2,
    unitPrice: "50000.00", lineTotal: "110000.00",
    modifiers: [{ name: "Qo‘shimcha go‘sht", quantity: 1, price: "5000.00" }],
  }],
};
const order = {
  id: "order-one", number: "#42", status: "Yangi buyurtma", statusCode: "NEW", type: "DELIVERY",
  total: "120000.00", createdAt: "2026-12-13T11:00:00Z",
};
const history = { ...order, id: "order-two", number: "#41", status: "Yetkazildi", statusCode: "COMPLETED" };
const quote = {
  ref: "ONLY-LOCAL", total: order.total, subtotal: cart.total, deliveryFee: "10000.00",
  address: "Sinov ko‘chasi", items: cart.items,
};

try {
  for (const width of [320, 390, 430]) {
    const page = await browser.newPage({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    const requests = [];
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    let confirmed = false;
    let rejectNextQuote = true;
    await page.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "telegram.org" && url.pathname === "/js/telegram-web-app.js")
        return route.fulfill({
          contentType: "application/javascript",
          body: 'window.Telegram={WebApp:{initData:"checkout-fixture",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(cb){window.qaNativeBack=cb},offClick(){window.qaNativeBack=null}}}};',
        });
      if (url.hostname === "tile.openstreetmap.org") return route.fulfill({
        contentType: "image/png",
        body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=", "base64"),
      });
      if (url.origin !== origin) return route.abort();
      const key = url.pathname.split("/mini-app/")[1];
      if (url.pathname === "/products/lavash-fixture.webp" || url.pathname === "/_next/image" &&
          url.searchParams.get("url") === "/products/lavash-fixture.webp")
        return route.fulfill({
          contentType: "image/png",
          body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=", "base64"),
        });
      if (!key) return url.pathname.startsWith("/api/") ? route.abort() : route.continue();
      const payload = route.request().postDataJSON();
      assert.equal(payload.initData, "checkout-fixture");
      requests.push(key);
      const reply = (data) => route.fulfill({ json: { success: true, data } });
      if (key === "menu") return reply({ linked: true, cart, botLink: null, products: [{
        id: "product-1", name: "Sinov Lavash", price: 50000, revision: "preview",
        imageUrl: "/products/lavash-fixture.webp", category: { id: "cat", name: "Lavashlar" },
        variants: [], modifiers: [],
      }] });
      if (key === "cart/view") return reply(cart);
      if (key === "checkout/options") return reply({
        delivery: true,
        branches: [
          { id: "both", name: "Ikkala usul", pickup: true, delivery: true,
            coordinates: { latitude: 41.1970731, longitude: 69.2038921 },
            deliveryTiers: [{ maxKm: 1, fee: 0 }, { maxKm: 4, fee: 10000 }], deliveryMaxKm: 4 },
          { id: "pickup", name: "Faqat olib ketish", pickup: true, delivery: false },
        ],
        addresses: [{ id: "saved", label: "Sinov manzil" }],
      });
      if (key === "checkout/quote") {
        assert.deepEqual(payload, { initData: "checkout-fixture", branchId: "both", addressId: "saved" });
        if (rejectNextQuote) {
          rejectNextQuote = false;
          return route.fulfill({ status: 422, json: { success: false, error: { message: "Manzil yetkazib berish hududidan tashqarida." } } });
        }
        return reply(quote);
      }
      if (key === "checkout/confirm") {
        assert.equal(payload.ref, quote.ref);
        confirmed = true;
        return reply(order);
      }
      if (key === "checkout/orders") return reply(confirmed ? [order, history] : [history]);
      if (key === "checkout/order") {
        assert.equal(payload.orderId, order.id);
        return reply({
          ...order, subtotal: cart.total, deliveryFee: quote.deliveryFee,
          items: cart.items, address: quote.address, branchName: "Sinov filial", paymentMethod: "CASH", supportPhone: "+998900000000",
        });
      }
      throw new Error("Unexpected fixture request: " + key);
    });

    const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    const heading = (name) => page.getByRole("heading", { name, exact: true });
    await page.goto(origin + "/telegram");
    const assertDock = async (control) => {
      await control.waitFor();
      const geometry = await control.evaluate((element) => ({
        position: window.getComputedStyle(element.parentElement).position,
        height: element.getBoundingClientRect().height,
        bottom: element.getBoundingClientRect().bottom,
        viewport: window.innerHeight,
      }));
      assert.equal(geometry.position, "fixed");
      assert.ok(geometry.height >= 44);
      assert.ok(geometry.bottom <= geometry.viewport);
    };
    await assertDock(button(/Savatni ochish.*2/));
    await button(/Savat.*2/).first().click();
    await assertDock(button("Buyurtma berish"));
    const thumb = heading("Savat").locator("..").locator("li").first().locator("img");
    await thumb.waitFor();
    assert.equal(await thumb.getAttribute("loading"), "lazy");
    assert.equal(await thumb.getAttribute("fetchpriority"), "low");
    assert.equal(await thumb.getAttribute("width"), "56");
    assert.equal(await thumb.getAttribute("height"), "56");
    await thumb.evaluate((img) => img.decode());
    assert.equal(await heading("Savat").locator("..").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    await button("Buyurtma berish").click();
    const [backRect, headingRect, pickupRect, deliveryRect] = await Promise.all([
      button("Orqaga").boundingBox(), heading("Buyurtma berish").boundingBox(),
      button("Olib ketish").boundingBox(), button("Yetkazib berish").boundingBox(),
    ]);
    assert.ok(backRect.x < headingRect.x);
    assert.ok(Math.abs(backRect.y + backRect.height / 2 - headingRect.y - headingRect.height / 2) < 2);
    assert.ok(Math.abs(pickupRect.width - deliveryRect.width) < 1);
    assert.equal(pickupRect.y, deliveryRect.y);
    await page.getByText(/^To‘lov: naqd/).waitFor();
    const branch = page.getByRole("combobox", { name: "Filial" });
    assert.equal(await branch.inputValue(), "");
    await branch.selectOption("pickup");
    await button("Yetkazib berish").click();
    assert.equal(await branch.count(), 0);
    await page.getByText("Ikkala usul", { exact: true }).waitFor();
    assert.equal(await page.getByText(/Eng uzoq masofa|1 km gacha: bepul/).count(), 0);
    await page.locator(".leaflet-overlay-pane svg path").first().waitFor({ timeout: 7000 });
    assert.deepEqual(pageErrors, [], "Opening delivery with a valid radius must not crash");
    await button("Olib ketish").click();
    assert.equal(await branch.inputValue(), "both");
    await button("Yetkazib berish").click();
    assert.equal(await branch.count(), 0);
    await assertDock(button("Jami hisobni ko‘rish"));
    const street = page.getByRole("textbox", { name: "Ko‘cha" });
    await street.focus();
    await page.setViewportSize({ width, height: 470 });
    await page.locator("main[data-keyboard-open]").waitFor({ timeout: 5000 });
    assert.equal(await button("Jami hisobni ko‘rish").evaluate(
      (element) => window.getComputedStyle(element.parentElement).position,
    ), "static");
    await street.blur();
    await page.setViewportSize({ width, height: 740 });
    await page.locator("main[data-keyboard-open]").waitFor({ state: "detached", timeout: 5000 });
    // Submit an incomplete new address from the floating dock without calling the API.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const missingPoint = page.locator("#point-error");
    await button("Jami hisobni ko‘rish").click();
    await missingPoint.waitFor();
    await page.waitForFunction(() => {
      const alert = document.querySelector("#point-error");
      if (!alert) return false;
      const rect = alert.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    assert.equal(requests.includes("checkout/quote"), false);
    await page.getByRole("combobox", { name: "Yetkazish manzili" }).selectOption("saved");
    await button("Jami hisobni ko‘rish").click();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const quoteError = page.getByRole("alert").filter({ hasText: "Manzil yetkazib berish hududidan tashqarida." });
    await quoteError.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent?.includes("Manzil yetkazib berish hududidan tashqarida."));
    assert.ok(await quoteError.evaluate((node) => node.getBoundingClientRect().top >= 0));
    await button("Jami hisobni ko‘rish").click();
    await heading("Yakuniy hisob").waitFor();
    assert.equal(await heading("Yakuniy hisob").evaluate((el) => el === el.ownerDocument.activeElement), true);
    await page.getByText("Qo‘shimcha go‘sht").waitFor();
    await page.getByText(/^10[\s.,]000 so‘m$/).waitFor();
    await page.getByText(/^120[\s.,]000 so‘m$/).waitFor();
    assert.equal(requests.includes("checkout/confirm"), false);
    await assertDock(button("Buyurtmani tasdiqlash"));
    await page.evaluate(() => { window.qaNativeBack?.(); });
    await heading("Buyurtma berish").waitFor();
    assert.equal(await branch.count(), 0);
    await page.getByText("Ikkala usul", { exact: true }).waitFor();
    await button("Jami hisobni ko‘rish").click();
    await button("Buyurtmani tasdiqlash").click();
    await heading("Buyurtmalar").waitFor();
    await page.getByText("Buyurtma yuborildi", { exact: true }).waitFor();
    const details = button("Buyurtma tafsilotlari");
    assert.equal(await details.getAttribute("aria-expanded"), "false");
    await details.click();
    await page.getByText("Sinov filial", { exact: false }).waitFor();
    assert.equal(await details.getAttribute("aria-expanded"), "true");
    assert.equal(await page.getByRole("link", { name: "Filialga qo‘ng‘iroq" }).getAttribute("href"), "tel:+998900000000");
    assert.equal(await page.getByText("#41", { exact: true }).count(), 0);
    await button("Tarix").click();
    await page.getByText("#41", { exact: true }).waitFor();
    assert.equal(await page.getByText("#42", { exact: true }).count(), 0);
    assert.equal(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    assert.equal(requests.filter((key) => key === "checkout/confirm").length, 1);
    assert.deepEqual(pageErrors, []);
    console.log("Checkout review and order receipt passed at " + width + " px");
    await page.close();
  }
} finally {
  await browser.close();
}
