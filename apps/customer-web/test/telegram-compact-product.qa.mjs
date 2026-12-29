/* global document, getComputedStyle, localStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:3935").origin;
if (!/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(origin))
  throw new Error("Run this fixture only against a loopback customer app.");

const product = {
  id: "lavash", name: "Tovuqli lavash", description: "Kichik yoki katta variantni tanlang.",
  revision: "fixture", price: 25000, imageUrl: "/menu-media/source/products/kurinniy-lavash.webp",
  category: { id: "lavash", name: "Lavashlar" },
  variants: [{ id: "s", name: "Kichik", price: 25000 }, { id: "l", name: "Katta", price: 30000 }],
  modifiers: [
    { id: "without", name: "Bodiringsiz", min: 0, max: 1, price: 0 },
    ...Array.from({ length: 24 }, (_, i) => ({
      id: "extra-" + i, name: "Sous " + (i + 1), min: 0, max: 1, price: 3000,
    })),
  ],
};
const noImage = { ...product, id: "plain", name: "Oddiy lavash", imageUrl: null };
const optional = { ...noImage, id:"optional", name:"Sinov ixtiyoriy", variants:[product.variants[0]], modifiers:[product.modifiers[0]] };
const burger = { ...noImage, id: "burger", name: "Chizburger", imageUrl: "/menu-media/source/products/chizburger.webp", variants: [], modifiers: [], category: { id: "burger", name: "Burgerlar" } };
const set = { ...burger, id: "set", name: "Lavash set", imageUrl: "/menu-media/source/products/set-lavash-canonical.webp", category: { id: "sets", name: "Setlar" } };
const drink = { ...burger, imageUrl: "/menu-media/source/categories/drinks.webp", id: "drink", name: "Sinov kola", category: {id:"drinks", name:"Ichimliklar"}, price: 7000 };
const water = { ...drink, id: "water", name: "Sinov suv", price: 3000 };
const sauce = { ...burger, id: "sauce", name: "Sinov ketchup", price: 4000,
  category: {id:"sauces",name:"Souslar"}, imageUrl: "/menu-media/source/products/ketchup.webp" };
const fixtureCategories = [
  {...product.category, code:"LAVASH"}, {...burger.category, code:"BURGER"},
  {...set.category, code:"SETS"}, {...drink.category, code:"DRINKS"}, {...sauce.category, code:"SAUCES"},
];
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const [width, height] of [[320, 640], [330, 660], [360, 700], [390, 740], [430, 790]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    let cart = { total: "0", items: [] };
    let added = 0;
    let quickAdds = 0;
    let edits = 0;
    let paired = 0;
    try {
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.hostname === "telegram.org" && /telegram-web-app\.js$/.test(url.pathname))
          return route.fulfill({contentType:"application/javascript",body:'window.Telegram={WebApp:{initData:"local-only",ready(){},expand(){}}};'});
        if (url.origin !== origin) return route.abort();
        if (!url.pathname.startsWith("/api/v1/telegram/mini-app/")) return url.pathname.startsWith("/api/") ? route.abort() : route.continue();
        const action = url.pathname.split("/mini-app/")[1];
        const input = request.postDataJSON();
        assert.equal(input.initData, "local-only");
        const reply = (data) => route.fulfill({json:{success:true,data}});
        if (action === "menu") return reply({ products: [product, burger, set, noImage, optional, drink, water, sauce], categories: fixtureCategories, linked: true, cart });
        if (action === "profile") return reply({ name: "Sinov", phone: "", addresses: [], favorites: [] });
        if (action === "cart" && input.productId === drink.id) {
          assert.equal(input.quantity, 1);
          assert.equal(input.variantId, null);
          assert.equal(cart.items[0]?.productId, product.id);
          paired++;
          cart = {total:"67000",items:[...cart.items,{id:"drink-line",productId:drink.id,name:drink.name,quantity:1,variant:null}]};
          return reply(cart);
        }
        if (action === "cart" && input.productId === sauce.id) {
          assert.equal(input.quantity, 1);
          assert.deepEqual(cart.items.map(({productId}) => productId), [product.id, drink.id]);
          cart = {total:"71000",items:[...cart.items,{id:"sauce-line",productId:sauce.id,name:sauce.name,quantity:1,variant:null}]};
          return reply(cart);
        }
        if (action === "cart" && input.productId === optional.id) {
          assert.equal(input.variantId, "s");
          assert.deepEqual(input.modifiers, [], "Quick plus never selects optional extras");
          cart = {total:"25000",items:[{id:"optional-line",productId:optional.id,name:optional.name,quantity:1,variant:"Kichik",modifiers:[]}]};
          return reply(cart);
        }
        if (action === "cart" && input.productId === burger.id) {
          assert.equal(input.variantId, null);
          assert.equal(input.quantity, 1);
          assert.deepEqual(input.modifiers, []);
          assert.match(input.operationKey, /^[a-z0-9-]{36}$/i);
          quickAdds++;
          cart = {total:"25000",items:[{id:"burger-line",productId:burger.id,name:burger.name,quantity:1,variant:null}]};
          return reply(cart);
        }
        if (action === "cart/quantity") {
          assert.ok(["burger-line","optional-line"].includes(input.itemId));
          const item = cart.items[0];
          assert.equal(input.expected, item.quantity);
          if (input.itemId === "burger-line") edits++;
          item.quantity += input.operation === "inc" ? 1 : -1;
          cart = item.quantity ? {total:String(item.quantity * 25000),items:[item]} : {total:"0",items:[]};
          return reply({...cart,changed:true});
        }
        if (action === "cart") {
          assert.equal(input.variantId,"l");
          assert.equal(input.quantity,2);
          assert.deepEqual(input.modifiers.filter((modifier) => modifier.quantity > 0), [{modifierId:"without",quantity:1}]);
          added++;
          cart = {total:"60000",items:[{id:"local",productId:product.id,name:product.name,quantity:2,variant:"Katta"}]};
          return reply(cart);
        }
        if (action === "cart/view") return reply(cart);
        if (action === "checkout/active") return reply([]);
        throw new Error("Unexpected request: "+action);
      });
      const visible = (loc) => loc.waitFor({state:"visible",timeout:12000});
      const button = (name) => page.getByRole("button",{name,exact:typeof name==="string"});
      const shot = async (filename) => {
        if (width !== 390 || !process.env.MAZETTO_SCREENSHOT_DIR) return;
        await page.screenshot({path:process.env.MAZETTO_SCREENSHOT_DIR+"/"+filename+".png",animations:"disabled"});
      };
      await page.goto(origin+"/telegram");
      const search = page.getByRole("searchbox",{name:"Taom qidirish"});
      await visible(search);
      const profile = button("Profil");
      const profileBox = await profile.boundingBox();
      assert.ok(profileBox && profileBox.width === 44 && profileBox.height === 44, "Profile retains a 44px touch target");
      assert.equal(await profile.evaluate((node) => getComputedStyle(node, "::before").top), "4px", "Profile circle stays visually compact");
      await profile.tap();
      const profileDialog = page.getByRole("dialog", { name: "Profil" });
      await visible(profileDialog.getByText(/Buyurtma holati/));
      assert.equal(await profileDialog.getByRole('switch').count(), 0);
      await profileDialog.getByRole("button", { name: "Profilni yopish" }).tap();
      await profileDialog.waitFor({ state: "hidden" });
      const sb = await search.boundingBox();
      assert.ok(sb?.height === 44, "Search remains smaller than the primary action but touch-friendly");
      await page.locator("main img").evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      assert.equal(await page.locator("#telegram-product-drink img").evaluate(node=>getComputedStyle(node).objectFit),"contain");
      await shot("02-Ingichka-qidiruv");
      const groupForBurger = page.getByRole("group",{name:"Chizburger miqdori"});
      const step = groupForBurger.locator("output");
      async function assertCompact(control, label) {
        const metrics = await control.evaluate((node) => {
          const hit = node.getBoundingClientRect();
          const face = getComputedStyle(node, "::before");
          return { width: hit.width, height: hit.height, inset: parseFloat(face.top) + parseFloat(face.bottom) };
        });
        assert.ok(metrics.width >= 44 && metrics.height >= 44, label + " retains its touch target");
        assert.equal(metrics.inset, 12, label + " paints a 32px face inside 44px");
      }
      const decrease = groupForBurger.getByRole("button",{name:/kamaytirish/});
      const increase = groupForBurger.getByRole("button",{name:/oshirish/});
      const [overlay, image] = await Promise.all([groupForBurger.boundingBox(), page.locator("#telegram-product-burger img").boundingBox()]);
      assert.ok(overlay && image &&
        overlay.x >= image.x && overlay.y >= image.y &&
        image.x + image.width - (overlay.x + overlay.width) > 0 &&
        image.x + image.width - (overlay.x + overlay.width) <= 12 &&
        image.y + image.height - (overlay.y + overlay.height) > 0 &&
        image.y + image.height - (overlay.y + overlay.height) <= 12 &&
        overlay.x + overlay.width / 2 >= image.x + image.width / 2 - 0.5 &&
        overlay.y + overlay.height / 2 > image.y + image.height / 2,
        "A 44px target stays inside and anchored to the photo's bottom right: " + JSON.stringify({ overlay, image }));
      await assertCompact(increase, "Quick add");
      await shot("03-Mahsulot-rasmidagi-miqdor");
      assert.equal(await decrease.isDisabled(), true, "An empty product shows its disabled minus");
      for (const [control, count] of [[increase,1], [increase,2], [decrease,1], [decrease,0]]) {
        await control.tap();
        await page.waitForFunction((wanted) => (document.querySelector('[aria-label="Chizburger savatdagi miqdori"]')?.textContent ?? "0") === String(wanted), count);
        if (count) {
          assert.equal(await step.textContent(), String(count));
          const colors = await step.evaluate((node) => [
            getComputedStyle(node.parentElement).backgroundColor,
            getComputedStyle(node).backgroundColor,
          ]);
          assert.deepEqual(colors, ["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"],
            "The quantity remains legible and the minus/plus group has no plate");
        } else {
          assert.equal(await step.textContent(), "0");
          assert.equal(await decrease.isDisabled(), true);
        }
        assert.ok(await search.isVisible(), "Editing a simple product stays on the menu");
      }
      assert.equal(quickAdds,1);
      assert.equal(edits,3);
      await search.fill("Sinov ixtiyoriy");
      const optionalGroup = page.getByRole("group", {name:"Sinov ixtiyoriy miqdori"});
      await optionalGroup.getByRole("button", {name:/oshirish/}).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="Sinov ixtiyoriy savatdagi miqdori"]')?.textContent === "1");
      assert.ok(await search.isVisible(), "Quick plus does not open optional extras");
      await optionalGroup.getByRole("button", {name:/kamaytirish/}).click();
      await page.waitForFunction(() => document.querySelector('[aria-label="Sinov ixtiyoriy savatdagi miqdori"]')?.textContent === "0");
      await search.fill("TOVUQLI");
      const configuration = page.getByRole("group", { name: "Tovuqli lavash miqdori" });
      const ambiguousPlus = configuration.getByRole("button", { name: /oshirish/ });
      await assertCompact(ambiguousPlus, "Configured plus");
      assert.ok(await ambiguousPlus.isDisabled(), "No variant is guessed on plus");
      assert.equal(await button(/Tanlash:/).count(), 0);
      await page.locator("#telegram-product-lavash").getByText(product.name,{exact:true}).tap();
      assert.equal(added,0,"Opening a configurable product does not add it");
      await visible(page.getByRole("heading",{name:product.name}));
      const media = page.locator('[data-has-photo="true"]');
      const photo = media.locator("img");
      // The optimizer can switch the source while the detail view is mounting.
      // Wait for the final source to load before decoding it.
      await page.waitForFunction(() => {
        const img = document.querySelector('[data-has-photo="true"] img');
        return img?.complete && img.naturalWidth > 0;
      }, null, {timeout: 8000});
      await photo.evaluate(img=>img.decode());
      const back = button(/Menyuga/);
      const [b, p] = await Promise.all([back.boundingBox(), photo.boundingBox()]);
      assert.ok(b && p && b.y > p.y && b.x > p.x && b.y+b.height < p.y+p.height && b.x+b.width < p.x+p.width, "Back stays on the photo");
      const addAtRest = button(/^Savatga qo‘shish ·/);
      await visible(addAtRest);
      const initialDock = await addAtRest.boundingBox();
      assert.ok(initialDock && initialDock.y + initialDock.height <= height && initialDock.y > height - 100,
        "Add floats at the bottom before reaching the end of the modifiers");
      const topBar = page.locator("main > header");
      const response = await page.evaluate(async () => {
        await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
        const main = document.querySelector("main");
        const header = main?.querySelector("header");
        const dock = main?.querySelector('[data-floating-add="true"] > div:last-child');
        const samples = [];
        // Repeated vertical scroll updates mimic finger movement and inertia.
        for (let step = 1; step <= 12; step++) {
          window.scrollTo(0, step * 42);
          await new Promise((resolve) => window.setTimeout(resolve, 24));
          samples.push({
            y: window.scrollY,
            scrolling: main?.hasAttribute("data-page-scrolling"),
            header: header && getComputedStyle(header).visibility,
            dock: dock && getComputedStyle(dock).visibility,
          });
        }
        return samples;
      });
      assert.ok(response.some(({ scrolling, header, dock }) => scrolling && header === "hidden" && dock === "hidden"),
        "Both bars hide during vertical scroll: " + JSON.stringify(response));
      await visible(topBar);
      await visible(addAtRest);
      assert.ok(await page.evaluate(() => window.scrollY > 350), "Chrome returned after scrolling stopped, not after jumping to the top");
      await page.waitForFunction((y) => Math.abs((document.querySelector('main [data-floating-add="true"] > div:last-child button[aria-label*="Savatga"]')?.getBoundingClientRect().top ?? -999) - y) < 2, initialDock.y);
      const middleDock = await addAtRest.boundingBox();
      assert.ok(middleDock && Math.abs(middleDock.y - initialDock.y) < 2);
      await page.evaluate(() => window.scrollTo(0, 0));
      await visible(topBar);
      await visible(addAtRest);
      const group=page.getByRole("group",{name:"Taom turi"});
      const [sm, lg] = await Promise.all([group.getByRole("button",{name:/Kichik/}).boundingBox(),group.getByRole("button",{name:/Katta/}).boundingBox()]);
      assert.ok(sm && lg && Math.abs(sm.y-lg.y)<1 && Math.abs(sm.height-lg.height)<1 && Math.abs(sm.width-lg.width)<1,"Variants should be evenly aligned");
      const [minus,plus] = await Promise.all([button("Taom miqdori kamaytirish").boundingBox(),button("Taom miqdori oshirish").boundingBox()]);
      assert.ok(minus && plus && minus.height===plus.height && minus.width===plus.width && plus.width===44 && plus.height===44, "Quantity buttons should match");
      await button(/Katta/).click();
      await page.getByRole("checkbox",{name:/Bodiringsiz/}).check();
      await button("Taom miqdori oshirish").click();
      const add = button(/Savatga qo‘shish.*60\D?000/);
      await visible(add);
      await page.waitForFunction(() => (document.querySelector('main [data-floating-add="true"] > div:last-child button[aria-label*="Savatga"]')?.getBoundingClientRect().bottom ?? Infinity) <= window.innerHeight);
      const addBox = await add.boundingBox();
      assert.ok(addBox && addBox.y+addBox.height<=height,"Add stays inside the viewport after quantity changes");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
      await shot("01-Ixcham-taom-oynasi");
      await back.click();
      assert.equal(await search.inputValue(),"TOVUQLI");
      await page.getByText("Tovuqli lavash",{exact:true}).click();
      await button(/Katta/).click();
      await page.getByRole("checkbox",{name:/Bodiringsiz/}).check();
      await button("Taom miqdori oshirish").click();
      await button(/^Savatga qo‘shish ·/).click();
      await visible(button(/Savatni ochish/));
      assert.equal(added,1);
      await button(/Savatni ochish/).click();
      const cartQty = page.getByRole("region", { name: "Savat", exact: true }).getByRole("button", { name: /Tovuqli lavash soni kamaytirish/ });
      const boxModel = await cartQty.evaluate((button) => {
        const group = button.parentElement, children = [...group.children];
        const [minus, center, plus] = children.map((item) => item.getBoundingClientRect());
        return {
          height: group.getBoundingClientRect().height,
          radius: parseFloat(getComputedStyle(group).borderTopLeftRadius),
          buttons: [minus, plus].map((item) => [item.width, item.height]),
          centered: Math.abs((center.left-minus.right)-(plus.left-center.right)) < 1,
        };
      });
      assert.deepEqual(boxModel, { height: 52, radius: 26, buttons: [[44,44],[44,44]], centered: true });
      const suggestions = page.getByRole("complementary", {name:"Taomingizga mos"});
      await visible(suggestions);
      assert.deepEqual(await suggestions.locator("h3").allTextContents(), ["Ichimliklar", "Souslar"]);
      assert.equal(await suggestions.getByRole("button", {name:/Savatga qo‘shish:/}).count(), 3);
      assert.equal(await suggestions.locator("li img").count(), 3);
      const drinkGroup=suggestions.locator("ul[data-suggestion-columns='2']");
      await drinkGroup.waitFor();
      const cols=await drinkGroup.evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" "));
      assert.equal(cols.length,2);assert.ok(Math.abs(parseFloat(cols[0])-parseFloat(cols[1]))<1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
      const goWithMeal = suggestions.getByRole("button",{name:"Savatga qo‘shish: Sinov kola"});
      await assertCompact(goWithMeal,"Cart pairing");
      const photoControl = await goWithMeal.evaluate((button) => {
        const photo=button.parentElement?.querySelector("img");
        const b=button.getBoundingClientRect(), image=photo?.getBoundingClientRect();
        return Boolean(image && image.width > 44 && image.height > 44 &&
          getComputedStyle(button).position === "absolute" && b.bottom <= image.bottom && b.right <= image.right);
      });
      assert.ok(photoControl, "Suggestion action is on the bottom-right of its photo, not a separate row");
      await page.waitForFunction(() => {
        const images = document.querySelectorAll('aside[aria-labelledby="telegram-cart-suggestions"] li img');
        return images.length === 3 && [...images].every((img) => img.complete && img.naturalWidth > 0);
      }, null, { timeout: 8000 });
      await shot("02-Savat-tavsiyalari");
      await goWithMeal.tap();
      await visible(page.getByRole("status").filter({hasText:"Sinov kola"}));
      assert.equal(paired,1);
      assert.deepEqual(await suggestions.locator("h3").allTextContents(), ["Souslar"]);
      const addSauce = suggestions.getByRole("button",{name:"Savatga qo‘shish: Sinov ketchup"});
      await assertCompact(addSauce, "Sauce pairing");
      await addSauce.tap();
      await visible(page.getByRole("status").filter({hasText:"Sinov ketchup"}));
      assert.equal(await suggestions.count(),0,"Already added groups are never suggested again");
      await page.getByRole("region",{name:"Savat",exact:true}).getByRole("button",{name:/Menyuga/}).click();
      await visible(search);

      await search.fill("Oddiy");
      await page.getByText(noImage.name,{exact:true}).click();
      const fallback = page.locator('[data-has-photo="false"]');
      assert.equal(await fallback.locator("img").count(),0);
      await fallback.getByRole("button",{name:/Menyuga/}).click();
      await visible(search);
      await search.fill("TOVUQLI");
      for (const locale of ["uz", "ru"]) {
        if (locale === "ru") {
          await page.evaluate(() => localStorage.setItem("mazetto.telegram.locale", "ru"));
          await page.reload();
          await page.locator('html[lang="ru"]').waitFor();
        }
        const card = page.locator("#telegram-product-lavash").locator("..");
        const choose = card.locator('[data-quantity="true"] [data-compact-control="add"]');
        await visible(choose);
        assert.ok(await choose.isDisabled());
        const bounds = await choose.evaluate((target) => {
          const b = target.getBoundingClientRect();
          const g = target.parentElement.getBoundingClientRect();
          const card = target.closest("article").getBoundingClientRect();
          return { width: b.width, height: b.height, leftGap: b.left - card.left, rightGap: card.right - b.right, bottomGap: g.bottom - b.bottom };
        });
        assert.ok(bounds.width >= 44 && bounds.height >= 44 && bounds.leftGap >= 0 && bounds.rightGap >= 0 && bounds.bottomGap >= 0,
          `${width}px ${locale} configured action must fit: ${JSON.stringify(bounds)}`);
      }
      console.log(`${width}×${height}: slim search, overlay back, symmetric controls, visible add, return and cart passed.`);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
