/* global document */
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
  modifiers: [{ id: "without", name: "Bodiringsiz", min: 0, max: 1, price: 0 }],
};
const noImage = { ...product, id: "plain", name: "Oddiy lavash", imageUrl: null };
const burger = { ...noImage, id: "burger", name: "Chizburger", imageUrl: "/menu-media/source/products/chizburger.webp", variants: [], modifiers: [], category: { id: "burger", name: "Burgerlar" } };
const set = { ...burger, id: "set", name: "Lavash set", imageUrl: "/menu-media/source/products/set-lavash-canonical.webp", category: { id: "sets", name: "Setlar" } };
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const [width, height] of [[320, 640], [390, 740], [430, 790]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block" });
    let cart = { total: "0", items: [] };
    let added = 0;
    let quickAdds = 0;
    let edits = 0;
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
        if (action === "menu") return reply({ products: [product, burger, set, noImage], linked: true, cart });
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
          assert.equal(input.itemId, "burger-line");
          const item = cart.items[0];
          assert.equal(input.expected, item.quantity);
          edits++;
          item.quantity += input.operation === "inc" ? 1 : -1;
          cart = item.quantity ? {total:String(item.quantity * 25000),items:[item]} : {total:"0",items:[]};
          return reply({...cart,changed:true});
        }
        if (action === "cart") {
          assert.equal(input.variantId,"l");
          assert.equal(input.quantity,2);
          assert.deepEqual(input.modifiers,[{modifierId:"without",quantity:1}]);
          added++;
          cart = {total:"60000",items:[{id:"local",name:product.name,quantity:2,variant:"Katta"}]};
          return reply(cart);
        }
        if (action === "cart/view") return reply(cart);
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
      const sb = await search.boundingBox();
      assert.ok(sb?.height >= 32 && sb.height <= 36, "Search should stay slim");
      await page.locator("main img").evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      await shot("02-Ingichka-qidiruv");
      const groupForBurger = page.getByRole("group",{name:"Chizburger miqdori"});
      const step = groupForBurger.locator("output");
      const decrease = groupForBurger.getByRole("button",{name:/kamaytirish/});
      const increase = groupForBurger.getByRole("button",{name:/oshirish/});
      const [overlay, image] = await Promise.all([groupForBurger.boundingBox(), page.locator("#telegram-product-burger img").boundingBox()]);
      assert.ok(overlay && image && overlay.x+overlay.width < image.x+image.width &&
        overlay.x > image.x+image.width/4 && overlay.y+overlay.height < image.y+image.height &&
        overlay.y > image.y+image.height/2, "Quick quantity sits at the photo's bottom right");
      await shot("03-Mahsulot-rasmidagi-miqdor");
      assert.ok(await decrease.isDisabled());
      for (const [control, count] of [[increase,1], [increase,2], [decrease,1], [decrease,0]]) {
        await control.tap();
        await page.waitForFunction((wanted) => document.querySelector('[aria-label="Chizburger savatdagi miqdori"]')?.textContent === String(wanted), count);
        assert.equal(await step.textContent(), String(count));
        assert.ok(await search.isVisible(), "Editing a simple product stays on the menu");
      }
      assert.equal(quickAdds,1);
      assert.equal(edits,3);
      await search.fill("TOVUQLI");
      await button("Tovuqli lavash miqdorini oshirish").tap();
      assert.equal(added,0,"Opening a configurable product does not add it");
      await visible(page.getByRole("heading",{name:product.name}));
      const media = page.locator('[data-has-photo="true"]');
      const photo = media.locator("img");
      await photo.evaluate(img=>img.decode());
      const back = button(/Menyuga/);
      const [b, p] = await Promise.all([back.boundingBox(), photo.boundingBox()]);
      assert.ok(b && p && b.y > p.y && b.x > p.x && b.y+b.height < p.y+p.height && b.x+b.width < p.x+p.width, "Back stays on the photo");
      const group=page.getByRole("group",{name:"Taom turi"});
      const [sm, lg] = await Promise.all([group.getByRole("button",{name:/Kichik/}).boundingBox(),group.getByRole("button",{name:/Katta/}).boundingBox()]);
      assert.ok(sm && lg && Math.abs(sm.y-lg.y)<1 && Math.abs(sm.height-lg.height)<1 && Math.abs(sm.width-lg.width)<1,"Variants should be evenly aligned");
      const [minus,plus] = await Promise.all([button("Miqdor kamaytirish").boundingBox(),button("Miqdor oshirish").boundingBox()]);
      assert.ok(minus && plus && minus.height===plus.height && minus.width===plus.width && plus.width===36, "Quantity buttons should match");
      await button(/Katta/).click();
      await page.getByRole("checkbox",{name:/Bodiringsiz/}).check();
      await button("Miqdor oshirish").click();
      const add = button(/Savatga qo‘shish.*60\D?000/);
      const addBox = await add.boundingBox();
      assert.ok(addBox && addBox.y+addBox.height<=height,"Example add button fits without scrolling");
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
      await shot("01-Ixcham-taom-oynasi");
      await back.click();
      assert.equal(await search.inputValue(),"TOVUQLI");
      await page.getByText("Tovuqli lavash",{exact:true}).click();
      await button(/Katta/).click();
      await page.getByRole("checkbox",{name:/Bodiringsiz/}).check();
      await button("Miqdor oshirish").click();
      await button(/Savatga qo‘shish/).click();
      await visible(button(/Savatni ochish/));
      assert.equal(added,1);
      await search.fill("Oddiy");
      await page.getByText(noImage.name,{exact:true}).click();
      const fallback = page.locator('[data-has-photo="false"]');
      assert.equal(await fallback.locator("img").count(),0);
      await fallback.getByRole("button",{name:/Menyuga/}).click();
      await visible(search);
      console.log(`${width}×${height}: slim search, overlay back, symmetric controls, visible add, return and cart passed.`);
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
