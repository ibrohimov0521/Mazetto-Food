/* global document, localStorage, window */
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
  const widths = process.env.QA_TELEGRAM_WIDTH
    ? [Number(process.env.QA_TELEGRAM_WIDTH)] : [320, 390, 430, 768, 1440];
  const locales = process.env.QA_TELEGRAM_LOCALE ? [process.env.QA_TELEGRAM_LOCALE] : ["uz", "ru"];
  for (const { width, locale } of widths.flatMap((width) => locales.map((locale) => ({ width, locale })))) {
    const ru = locale === "ru";
    const labels = ru ? {
      details: "Оформление заказа", review: "Итоговый расчёт", back: "Назад", pickup: "Самовывоз", delivery: "Доставка",
      cash: "Оплата: наличными", branch: "Филиал", showQuote: "Посмотреть расчёт", street: "Улица",
      deliveryAddress: "Адрес доставки", quoteError: "Адрес находится за пределами зоны доставки.",
      total: /^120[\s.,]000\sсум$/, place: /^Оформить заказ · 120[\s.,]000\sсум$/,
    } : {
      details: "Buyurtma berish", review: "Yakuniy hisob", back: "Orqaga", pickup: "Olib ketish", delivery: "Yetkazib berish",
      cash: "To‘lov: naqd", branch: "Filial", showQuote: "Hisobni ko‘rish", street: "Ko‘cha",
      deliveryAddress: "Yetkazish manzili", quoteError: "Manzil yetkazib berish hududidan tashqarida.",
      total: /^120[\s.,]000\sso‘m$/, place: /^Buyurtma berish · 120[\s.,]000\sso‘m$/,
    };

    const page = await browser.newPage({ viewport: { width, height: 740 }, isMobile: width < 768, hasTouch: width < 768, serviceWorkers: "block" });
    await page.addInitScript((language) => localStorage.setItem("mazetto.telegram.locale", language), locale);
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
      if (url.pathname === "/api/v1/geocoding/reverse") {
        assert.equal(route.request().method(), "GET");
        assert.equal(url.searchParams.get("lang"), locale);
        for (const coordinate of ["lat", "lng"]) {
          assert.notEqual(url.searchParams.get(coordinate), null);
          assert.ok(Number.isFinite(Number(url.searchParams.get(coordinate))));
        }
        return route.fulfill({ json: { success: true, data: { label: "7, Sinov ko‘chasi, Toshkent", inCity: true, houseNumber: "7" } } });
      }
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
      if (key === "checkout/active") return reply(confirmed ? [order] : []);
      if (key === "checkout/tracking") return reply({ status:"waiting", location:null });
      if (key === "checkout/quote") {
        if (payload.addressId !== "saved") return reply({...quote,ref:"OTHER-PREVIEW"});
        assert.deepEqual(payload, { initData: "checkout-fixture", branchId: "both", addressId: "saved" });
        if (rejectNextQuote) {
          rejectNextQuote = false;
          return route.fulfill({ status: 422, json: { success: false, error: { message: "Manzil yetkazib berish hududidan tashqarida." } } });
        }
        return reply(quote);
      }
      if (key === "checkout/confirm") {
        assert.deepEqual(payload, { initData: "checkout-fixture", ref: quote.ref });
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
    await page.waitForFunction((language) => document.documentElement.lang === language, locale);
    const assertDock = async (control,minHeight=44) => {
      // Scrolling may transiently animate the fixed dock below the viewport.
      await page.locator("main[data-page-scrolling]").waitFor({ state: "detached" });
      await control.waitFor();
      await control.evaluate((element) => Promise.all(
        element.parentElement.getAnimations().map((animation) => animation.finished.catch(() => {})),
      ));
      const geometry = await control.evaluate((element) => ({
        position: window.getComputedStyle(element.parentElement).position,
        height: element.getBoundingClientRect().height,
        bottom: element.getBoundingClientRect().bottom,
        viewport: window.innerHeight,
      }));
      assert.equal(geometry.position, "fixed");
      assert.ok(geometry.height >= minHeight);
      assert.ok(geometry.bottom <= geometry.viewport);
    };
    await assertDock(button(/(?:Savatni ochish|Открыть корзину).*2/i));
    await page.locator("header nav").getByRole("button", {name: /(?:Savat|Корзина).*2/i}).click();
    await assertDock(button(/^(?:To‘lovga|К оплате)$/));
    const thumb = heading(ru ? /^(?:Savat|Корзина)$/ : "Savat").locator("../..").locator("li").first().locator("img");
    await thumb.waitFor();
    assert.equal(await thumb.getAttribute("loading"), "lazy");
    assert.equal(await thumb.getAttribute("fetchpriority"), "low");
    assert.equal(await thumb.getAttribute("width"), "56");
    assert.equal(await thumb.getAttribute("height"), "56");
    await thumb.evaluate((img) => img.decode());
    assert.equal(await heading(ru ? /^(?:Savat|Корзина)$/ : "Savat").locator("../..").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    const cartTotal=page.locator('[class*="actionTotal"] strong');
    await cartTotal.waitFor();
    assert.ok(await cartTotal.isVisible(),"Actual cart total visible before checkout");
    const rowPrice=page.locator('[class*="linePrice"]').first();
    assert.equal(await rowPrice.evaluate(el=>window.getComputedStyle(el).whiteSpace),"nowrap");
    assert.ok(await rowPrice.evaluate(el=>el.scrollWidth<=el.clientWidth+1),"Cart price fits on one line");
    await button(/^(?:To‘lovga|К оплате)$/).click();
    const [backRect, headingRect, pickupRect, deliveryRect] = await Promise.all([
      button(labels.back).boundingBox(), heading(labels.details).boundingBox(),
      button(labels.pickup).boundingBox(), button(labels.delivery).boundingBox(),
    ]);
    assert.ok(backRect.x < headingRect.x);
    assert.ok(Math.abs(backRect.y + backRect.height / 2 - headingRect.y - headingRect.height / 2) < 2);
    assert.ok(Math.abs(pickupRect.width - deliveryRect.width) < 1);
    assert.equal(pickupRect.y, deliveryRect.y);
    await page.getByText(labels.cash, { exact: true }).waitFor();
    const branch = page.getByRole("combobox", { name: labels.branch, exact: true });
    assert.equal(await branch.inputValue(), "");
    await button(ru?"Выберите филиал":"Filialni tanlang").waitFor();
    await branch.selectOption("pickup");
    await button(labels.delivery).click();
    assert.equal(await branch.count(), 0);
    await page.getByText("Ikkala usul", { exact: true }).waitFor();
    assert.equal(await page.getByText(/Eng uzoq masofa|1 km gacha: bepul/).count(), 0);
    await button(ru?"Укажите адрес":"Manzilni belgilang").waitFor();
    const openFullMap = button(ru ? "Изменить адрес на карте" : "Xaritada manzilni belgilash");
    assert.equal((await openFullMap.innerText()).trim(),ru?"Указать на карте":"Xaritada belgilash");
    const locationRect=await openFullMap.boundingBox();
    assert.ok(locationRect.height>=44&&locationRect.height<=52,"Location action is a single compact row");
    const streetBefore=page.getByRole("textbox",{name:labels.street});
    assert.ok(await streetBefore.evaluate(el=>{
      const css=window.getComputedStyle(el);
      return el.getBoundingClientRect().height>=44&&el.getBoundingClientRect().height<=46&&css.backgroundColor==="rgba(0, 0, 0, 0)"&&parseFloat(css.borderTopWidth)===0;
    }),"Flat readable input without an oversized filled card");
    if(width===390&&!ru&&process.env.MAZETTO_SCREENSHOT_DIR)await page.screenshot({path:process.env.MAZETTO_SCREENSHOT_DIR+"/02-Dense-address.png",animations:"disabled"});
    await openFullMap.click();
    const fullMap=page.getByRole("dialog",{name:labels.deliveryAddress});
    await fullMap.waitFor();
    await page.locator(".leaflet-overlay-pane svg path").first().waitFor({ timeout: 7000 });
    assert.deepEqual(pageErrors, [], "Opening delivery with a valid radius must not crash");
    const dialogRect=await fullMap.boundingBox();
    assert.ok(dialogRect && Math.abs(dialogRect.width-width)<1 && dialogRect.height>=739);
    const confirmMap=fullMap.getByRole("button",{name:ru?"Подтвердить адрес":"Manzilni tasdiqlash"});
    await confirmMap.click();
    await fullMap.getByRole("alert").first().waitFor();
    assert.equal(requests.includes("checkout/confirm"),false);
    await page.evaluate(()=>window.qaNativeBack());
    await fullMap.waitFor({state:"hidden"});
    await openFullMap.click();
    const map = fullMap.locator(".leaflet-container");
    const mapRect = await map.boundingBox();
    assert.ok(mapRect);
    // Pick near the valid branch center, away from controls and map bounds.
    await map.click({ position: { x: Math.floor(mapRect.width / 2) + 16, y: Math.floor(mapRect.height / 2) } });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("input")].some((input) => input.value.includes("Sinov ko‘chasi")),
      null, { timeout: 7000 },
    );
    if (width === 390 && !ru && process.env.MAZETTO_SCREENSHOT_DIR)
      await page.screenshot({ path: process.env.MAZETTO_SCREENSHOT_DIR + "/03-Manzil-xaritasi.png", animations: "disabled" });
    await confirmMap.click();
    await fullMap.waitFor({state:"hidden"});
    await button(labels.pickup).click();
    assert.equal(await branch.inputValue(), "both");
    await button(labels.delivery).click();
    assert.equal(await branch.count(), 0);
    const street = page.getByRole("textbox", { name: labels.street });
    await street.focus();
    await page.setViewportSize({ width, height: 470 });
    await page.locator("main[data-keyboard-open]").waitFor({ timeout: 5000 });
    const dockButton=page.locator("main fieldset").locator("button").filter({hasText:/Hisobni ko‘rish|Buyurtma berish|Посмотреть расчёт|Оформить заказ|Hisoblanmoqda|Рассчитываем/}).last();
    assert.equal(await dockButton.evaluate(element=>window.getComputedStyle(element.parentElement).position),"static");
    await street.blur();
    await page.setViewportSize({ width, height: 740 });
    await page.locator("main[data-keyboard-open]").waitFor({ state: "detached", timeout: 5000 });
    await page.getByRole("combobox", { name: labels.deliveryAddress, exact: true }).selectOption("saved");
    const quoteError = page.getByRole("alert").filter({ hasText: labels.quoteError });
    await quoteError.waitFor();
    assert.equal(requests.includes("checkout/confirm"), false);
    await button(labels.showQuote).click();
    await button(labels.place).waitFor();
    const quoteSummary=page.locator('details[class*="summary"]');
    const shipping=page.locator('[class*="dockTotal"]');
    assert.ok(await shipping.isVisible(),"Delivery fee is visible before expanding billing");
    assert.match(await shipping.innerText(),/10\s*000/);
    await page.getByText(ru?"Состав и стоимость":"Tarkib va narx",{exact:true}).click();
    assert.equal(await quoteSummary.getAttribute("open"),"");
    assert.equal(await shipping.isVisible(),false,"Avoid duplicate delivery fee while details open");
    await page.getByText("Qo‘shimcha go‘sht").waitFor();
    await page.locator("dd").filter({ hasText: labels.total }).waitFor();
    assert.equal(requests.includes("checkout/confirm"), false);
    await assertDock(button(labels.place),48);
    if (width === 390 && !ru && process.env.MAZETTO_SCREENSHOT_DIR)
      await page.screenshot({ path: process.env.MAZETTO_SCREENSHOT_DIR + "/04-Tasdiqlash.png", animations: "disabled" });
    await button(labels.place).evaluate(control=>{control.click();control.click();});
    await page.getByRole("dialog",{name:ru?"Отследить курьера":"Kuryerni kuzatish"}).waitFor();
    await page.getByRole("dialog").getByRole("button",{name:labels.back,exact:true}).click();
    await heading(/^(?:Buyurtmalar|Заказы)$/).waitFor();
    await page.getByText(/^(?:Buyurtma yuborildi|Заказ отправлен)$/).waitFor();
    const activeCard=page.getByRole("button").filter({hasText:"#42"});
    await activeCard.waitFor();
    assert.equal(await page.locator(".leaflet-container").count(),0,"Back must remove the map, not leave a preview");
    assert.equal(await page.locator("#telegram-order-details").count(),0,"Receipt stays collapsed");
    await activeCard.click();
    const reopened=page.getByRole("dialog",{name:ru?"Отследить курьера":"Kuryerni kuzatish"});
    await reopened.waitFor();
    await page.evaluate(()=>window.qaNativeBack());
    await reopened.waitFor({state:"detached"});
    await activeCard.waitFor();
    await activeCard.click();
    await reopened.waitFor();
    await reopened.getByRole("button",{name:ru?"Детали":"Tafsilotlar",exact:true}).click();
    await page.getByText("Sinov filial", { exact: false }).waitFor();
    const timeline=page.locator('[class*="timelineDisclosure"]');
    assert.equal(await timeline.getAttribute("open"),null,"Timeline doesn't crowd receipt until opened");
    await timeline.locator("summary").click();
    assert.equal(await timeline.getAttribute("open"),"");
    const branchCall=page.getByRole("link",{name:/^(?:Filialga qo‘ng‘iroq|Позвонить в филиал)$/});
    assert.equal(await branchCall.getAttribute("href"),"tel:+998900000000");
    const addressEdit=page.getByRole("button",{name:ru?"Изменить адрес":"Manzilni o‘zgartirish",exact:true});
    const callRect=await branchCall.boundingBox(), addressRect=await addressEdit.boundingBox();
    assert.ok(Math.abs(callRect.width-addressRect.width)<=1&&callRect.height>=48&&Math.abs(callRect.height-addressRect.height)<=1,"Matching help action buttons: "+JSON.stringify({callRect,addressRect}));
    assert.equal(await page.getByText("#41", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button",{name:/^(?:Tarix|История)$/}).count(),0,"Detail has its own compact screen");
    await page.evaluate(()=>window.qaNativeBack());
    await heading(/^(?:Buyurtmalar|Заказы)$/).waitFor();
    await button(/^(?:Tarix|История)$/).click();
    await page.getByText("#41", { exact: true }).waitFor();
    assert.equal(await page.getByText("#42", { exact: true }).count(), 0);
    assert.equal(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    assert.equal(requests.filter((key) => key === "checkout/confirm").length, 1);
    assert.deepEqual(pageErrors, []);
    console.log("Checkout review and order receipt passed at " + width + " px (" + locale + ")");
    await page.close();
  }
} finally {
  await browser.close();
}
