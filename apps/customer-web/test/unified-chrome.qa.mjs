/* global document, getComputedStyle, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.argv[2] ?? "http://localhost:4035");
assert.match(base.origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch();
function contrast(front, back) {
  const components = (s) => {
    const rgb = s.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    assert.equal(rgb?.length, 3, s);
    return rgb.map((x) => x / 255).map((x) => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  };
  const luma = (rgb) => rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
  const a = luma(components(front)), b = luma(components(back));
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}

try {
  for (const [width, language] of [[320,"uz"],[390,"ru"],[430,"uz"],[1440,"ru"]]) {
    for (const theme of ["light","dark"]) {
      const page = await browser.newPage({viewport:{width,height:850},colorScheme: theme,serviceWorkers:"block"});
      try {
        await page.addInitScript((value) => {
          localStorage.setItem("mazetto.customer.theme", value);
          localStorage.setItem("mazetto.customer.splash.seen","1");
          if (!localStorage.getItem("mazetto.customer.cart")) {
            localStorage.setItem("mazetto.customer.cart",JSON.stringify([{key:"fixture-optional-small--",productId:"fixture-optional",variantId:"small",productName:"Sinov lavash",variantName:"Kichik",quantity:2,unitPrice:"25000",modifiers:[]}]));
          }
        },theme);
        await page.route("**/*",(r)=>{
          if (new URL(r.request().url()).origin!==base.origin) return r.abort();
          const path=new URL(r.request().url()).pathname;
          if (path.startsWith("/api/v1/")) {
            if (r.request().method()!=="GET") return r.abort();
            return r.fulfill({json:{success:true,data:[]}});
          }
          return r.continue();
        });
        const prefix=language==="ru"?"/ru":"";
        await page.goto(new URL(prefix+"/menu",base).href);
        const card=page.locator("article[data-product-card]").filter({has:page.getByRole("link",{name:"Sinov lavash",exact:true})});
        const minus=card.locator("button[data-compact-control=step]");
        await card.locator('button[data-compact-control="step"]:not(:disabled)').waitFor();
        assert.equal(await minus.isEnabled(),true);
        const pair=await minus.evaluate((el)=>[getComputedStyle(el).color,getComputedStyle(el,"::before").backgroundColor]);
        assert.ok(contrast(...pair)>=4.5,JSON.stringify({width,theme,pair,ratio:contrast(...pair)}));
        const inactive=page.locator("article[data-product-card]").filter({has:page.getByRole("link",{name:"Variantli lavash",exact:true})}).locator("button[data-compact-control=step]");
        assert.ok(await inactive.isDisabled());
        const disabledPair=await inactive.evaluate((el)=>[getComputedStyle(el).color,getComputedStyle(el,"::before").backgroundColor]);
        assert.ok(contrast(...disabledPair)>=4.5,JSON.stringify({theme,disabledPair}));
        if(width<768){
          const nav=page.locator(".mf-bottom-nav");
          const rects=await nav.locator("a").evaluateAll((a)=>a.map((n)=>[Math.round(n.getBoundingClientRect().height),parseFloat(getComputedStyle(n).borderTopLeftRadius),Math.round(n.querySelector("svg").getBoundingClientRect().height)]));
          assert.deepEqual(rects,Array.from({length:5},()=>[44,22,18]));
        }
        await page.goto(new URL(prefix+"/cart",base).href);
        const group=page.locator(".mf-cart-qty-cluster").first();
        await group.waitFor();
        const geometry=await group.evaluate((n)=>{
          const rect=e=>e.getBoundingClientRect(), [m,q,p]=[...n.children].map(rect), host=rect(n);
          return {w:[m.width,p.width],h:[m.height,p.height],outer:host.height,radius:parseFloat(getComputedStyle(n).borderTopLeftRadius),
            equalGap:Math.abs((q.left-m.right)-(p.left-q.right))<1,
            centered:Math.abs((m.top+m.height/2)-(host.top+host.height/2))<1,
            buttonRadius:[...n.querySelectorAll("button")].map((b)=>parseFloat(getComputedStyle(b).borderTopLeftRadius))};
        });
        assert.deepEqual(geometry,{w:[44,44],h:[44,44],outer:52,radius:26,equalGap:true,centered:true,buttonRadius:[22,22]});
        const note=page.locator(".mf-cart-summary .mf-surface-note").first();
        await note.waitFor();
        const noteColors=await note.evaluate((n)=>[getComputedStyle(n).color,getComputedStyle(n).backgroundColor]);
        assert.ok(contrast(...noteColors)>=4.5);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
        if(width===390 && process.env.MAZETTO_SCREENSHOT_DIR) {
          await page.screenshot({path:process.env.MAZETTO_SCREENSHOT_DIR+"/Web-Savat-"+theme+".png",animations:"disabled"});
        }
        console.log(width,language,theme,"photo minus contrast, cart symmetry, shell geometry PASS");
      } finally { await page.close(); }
    }
  }
} finally { await browser.close(); }
