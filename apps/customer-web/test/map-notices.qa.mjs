/* global document, getComputedStyle, navigator */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.argv[2] ?? "http://localhost:3976").origin;
assert.match(origin,/^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch();
try {
  for (const theme of ["light","dark"]) {
    const ctx = await browser.newContext({viewport:{width:320,height:600},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator.geolocation,"getCurrentPosition",{value:(_ok,error)=>{
        setTimeout(()=>error({code:1}),450);
      }});
    });
    await ctx.route("**/*",route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort());
    const page=await ctx.newPage();
    await page.goto(origin+"/checkout/preview");
    const add=page.getByRole("button",{name:/savatga qo.shi/i});
    const outer=page.getByRole("dialog");
    await add.click();
    try { await outer.waitFor({timeout:1800}); }
    catch { await add.click(); await outer.waitFor({timeout:10000}); }
    await outer.getByRole("button",{name:"Yetkazib berish"}).click();
    await outer.getByRole("button",{name:"Xaritani to‘liq ekranda ochish"}).click();
    const full=page.locator("dialog[data-address-map][open]");
    await full.waitFor();
    await page.evaluate(value=>{document.documentElement.dataset.mazeTheme=value;},theme);
    // If tile requests are rejected, manual address entry remains available.
    const mapError=full.locator(".mf-location-map-error");
    await mapError.waitFor({timeout:10000});
    const retry=mapError.getByRole("button");
    assert.ok((await retry.boundingBox()).height>=44);
    await full.getByRole("button",{name:/Joylashuvimni aniqlash/i}).click();
    await full.locator(".mf-map-gps-progress").waitFor();
    const denied=full.getByText(/Joylashuvga ruxsat berilmadi/);
    await denied.waitFor();
    await ctx.setOffline(true);
    const offline=full.getByText(/Internet aloqasi uzildi/);
    await offline.waitFor();
    assert.equal(await retry.isDisabled(),true);
    for (const text of [mapError,denied,offline]) {
      const contrast = await text.evaluate(element => {
        const values = css => css.match(/[\d.]+/g)?.map(Number) ?? [];
        const lum = ([r,g,b]) => [r,g,b].map(n => n / 255)
          .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
          .reduce((sum,n,i)=>sum+n*[0.2126,0.7152,0.0722][i],0);
        const ink=lum(values(getComputedStyle(element).color));
        for(let target=element;target;target=target.parentElement) {
          const fill=values(getComputedStyle(target).backgroundColor);
          if(fill.length===3||fill[3]===1) {
            const bg=lum(fill);
            return (Math.max(ink,bg)+0.05)/(Math.min(ink,bg)+0.05);
          }
        }
        return NaN;
      });
      assert.ok(contrast>=4.5,theme+" notice contrast "+contrast);
    }
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR) await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/address-map-"+theme+".png"});
    assert.ok(await full.locator("[data-address-sheet] input").count()>0);
    const shell=await full.boundingBox(), sheet=await full.locator("[data-address-sheet]").boundingBox();
    assert.ok(sheet.y+sheet.height<=shell.y+shell.height+1);
    await ctx.setOffline(false);
    await offline.waitFor({state:"hidden"});
    assert.equal(await retry.isEnabled(),true);
    await full.getByRole("button",{name:"Orqaga",exact:true}).click();
    await full.waitFor({state:"detached"});
    console.log(theme,"320 px: tile failure, GPS pending/denied, offline/reconnect, contrast >= 4.5 and sheet remains on screen");
    await ctx.close();
  }
} finally { await browser.close(); }
