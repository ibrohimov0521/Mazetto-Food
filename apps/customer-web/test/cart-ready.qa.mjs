/* global document, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:4190").origin;
assert.match(origin,/^http:\/\/localhost:\d+$/,"Local fixture only");
const browser=await chromium.launch();
try {
  for(const locale of ["uz","ru"]) for(const width of [320,390,1440]){
    const context=await browser.newContext({viewport:{width,height:844},isMobile:width<768,hasTouch:width<768,locale,serviceWorkers:"block",reducedMotion:"reduce"});
    let permitScripts,permitAuth;
    const scripts=new Promise(resolve=>{permitScripts=resolve});
    const auth=new Promise(resolve=>{permitAuth=resolve});
    try {
      const initial=width===390?2:0;
      if(initial)await context.addInitScript(quantity=>localStorage.setItem("mazetto.customer.cart",JSON.stringify([{key:"fixture-0-0-base--",productId:"fixture-0-0",productName:"Sinov ichimlik",unitPrice:"7000",quantity,modifiers:[]}])),initial);
      await context.route("**/*",async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.pathname.endsWith("/customer/auth/refresh")){await auth;return route.fulfill({status:401,json:{success:false}});}
        if(url.origin!==origin||!["GET","HEAD"].includes(req.method()))return route.abort();
        if(req.resourceType()==="script")await scripts;
        return route.continue();
      });
      const page=await context.newPage(),prefix=locale==="ru"?"/ru":"";
      await page.goto(origin+prefix+"/menu",{waitUntil:"commit"});
      const card=page.locator("#menu-product-fixture-0-0");
      await card.waitFor({timeout:15000});
      const add=card.locator('[data-compact-control="add"]');
      assert.equal(await add.isDisabled(),true,"SSR must not advertise an action before hydration");
      permitScripts();
      await add.waitFor({state:"visible"});
      await page.waitForFunction(el=>!el.disabled,await add.elementHandle());
      await page.waitForFunction(({id,count})=>document.querySelector(id+" output")?.textContent===String(count),{id:"#menu-product-fixture-0-0",count:initial});
      await add.click();
      await page.waitForFunction(({id,count})=>document.querySelector(id+" output")?.textContent===String(count),{id:"#menu-product-fixture-0-0",count:initial+1});
      assert.equal(await card.locator("output").textContent(),String(initial+1));
      console.log(locale,width,"SSR disabled, local cart ready without auth, first click works",initial,"->",initial+1);
    } finally {permitScripts();permitAuth();await context.close();}
  }
} finally {await browser.close();}
