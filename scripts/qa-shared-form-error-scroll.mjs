import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const source = (await readFile(new URL("../packages/ui/src/form-error-scroll.mjs", import.meta.url), "utf8"))
  .replace("export function installFormErrorScroll", "function installFormErrorScroll");
const browser = await chromium.launch();
try {
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 650 }, reducedMotion: "reduce" });
    await page.setContent(`
      <style>
        body { margin:0;font:17px sans-serif; }
        main { padding: 20px; }
        .filler {height:850px;}
        [role=alert] {background:#fdebe6; color:#97251c; min-height:36px}
        #bar {position:fixed;left:0;right:0;bottom:0;padding:10px;background:#f8fcf9;}
        #under {margin:0; padding:0;}
      </style>
      <main id="checkout" data-form-error-scope>
        <h1>Buyurtma berish</h1>
        <p id="checkout-error" data-form-error role="alert" hidden>Manzil yetkazish hududidan tashqarida.</p>
        <div class="filler"></div>
      </main>
      <section id="under" data-form-error-scope>
        <p id="unrelated" role="alert" hidden>Must be scoped out</p>
      </section>
      <div id="bar">
        <button id="checkout-submit" data-form-error-trigger="checkout">Jami hisobni ko‘rish</button>
        <button id="valid" data-form-error-trigger="checkout">Saqlash</button>
      </div>
      <script>
        document.querySelector('#checkout-submit').onclick = () => {
          setTimeout(() => {document.querySelector('#checkout-error').hidden=false}, 50);
        };
        document.querySelector('#valid').onclick = () => {
          setTimeout(() => {document.querySelector('#unrelated').hidden=false}, 30);
        };
      </script>
    `);
    await page.addScriptTag({ content: source + "\nwindow.stopScroll = installFormErrorScroll();" });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const bottom = await page.evaluate(() => scrollY);
    assert.ok(bottom > 300);
    await page.locator("#valid").click();
    await page.waitForTimeout(130);
    // Unrelated errors never move the current checkout.
    assert.ok((await page.evaluate(() => scrollY)) >= bottom);
    await page.locator("#checkout-submit").click();
    await page.waitForFunction(() => document.activeElement.id === "checkout-error");
    assert.ok(await page.locator("#checkout-error").evaluate(node => node.getBoundingClientRect().top >= 0));
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.locator("#checkout-submit").click();
    await page.waitForFunction(() => document.activeElement.id === "checkout-error");
    await page.close();
  }

  const native = await browser.newPage({ viewport: { width: 390, height: 650 } });
  await native.setContent(`
    <form id="shipping"><input id="street" required aria-label="Manzil">
      <input id="contact" required aria-label="Telefon">
      <div style="height:1000px"></div><button type="submit">Tasdiqlash</button>
    </form>`);
  await native.addScriptTag({ content: source + "\ninstallFormErrorScroll();" });
  await native.evaluate(() => {
    // Let the test verify the shared script, not Chromium's automatic scroll.
    document.addEventListener("invalid", e => e.preventDefault(), true);
    window.scrollTo(0, document.body.scrollHeight);
  });
  const nativeBottom = await native.evaluate(() => scrollY);
  await native.evaluate(() => document.querySelector("form").checkValidity());
  await native.waitForTimeout(80);
  assert.equal(await native.evaluate(() => scrollY), nativeBottom);
  await native.getByRole("button", { name: "Tasdiqlash" }).click();
  await native.waitForFunction(() => document.querySelector("#street").getBoundingClientRect().top >= 0 && scrollY <= 20);
  await native.close();

  const modal = await browser.newPage({ viewport: { width: 390, height: 650 } });
  await modal.setContent(`
    <div aria-hidden="true"><p role="alert" id="behind">Underlying alert</p></div>
    <section role="dialog" aria-label="Modal" style="position:fixed;inset:30px;overflow:auto;background:white">
      <div data-form-error-scope>
        <input id="house" aria-label="Uy" aria-describedby="dialog-error">
        <p id="dialog-error" role="alert" hidden>Uy yoki bino raqamini kiriting.</p>
        <div style="height:1000px"></div>
        <button data-form-error-trigger id="save">Saqlash</button>
      </div>
    </section>
    <script>
      document.querySelector('#save').onclick = () => {
        document.querySelector('#house').setAttribute('aria-invalid','true');
        document.querySelector('#dialog-error').hidden = false;
      };
    </script>
  `);
  await modal.addScriptTag({ content: source + "\ninstallFormErrorScroll();" });
  await modal.getByRole("button", { name: "Saqlash" }).click();
  await modal.waitForFunction(() => document.activeElement.id === "dialog-error");
  assert.ok(await modal.getByRole("dialog").evaluate(el => el.scrollTop < 80));
  assert.equal(await modal.evaluate(() => scrollY), 0);
  console.log("Playwright: repeated Mini App portal errors, unrelated scope protection, native required input, nested admin dialog at mobile/desktop widths.");
} finally {
  await browser.close();
}
