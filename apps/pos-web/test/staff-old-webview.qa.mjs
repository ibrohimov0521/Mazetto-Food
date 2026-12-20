/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.env.POS_WEB_URL ?? "http://127.0.0.1:3978").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch({ executablePath: process.env.MAZETTO_QA_CHROMIUM_PATH });
try {
  for (const [path, role, permissions, endpoint] of [
    ["/shift","CASHIER",["SHIFT_VIEW_OWN","POS_USE"],"/cash-register/shift"],
    ["/pos","CASHIER",["SHIFT_VIEW_OWN","POS_USE"],"/pos/catalog"],
    ["/kitchen","KITCHEN",["KITCHEN_VIEW"],"/kitchen/orders"],
    ["/waiter","WAITER",["TABLE_VIEW"],"/tables"],
    ["/courier","COURIER",["COURIER_DELIVERY_VIEW","SHIFT_VIEW_OWN"],"/courier/orders"],
  ]) {
    const context = await browser.newContext({ viewport:{width:390,height:800}, serviceWorkers:"block" });
    await context.addInitScript(({role,permissions}) => {
      delete AbortSignal.any;
      delete AbortSignal.timeout;
      localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user:{ id:"qa",employeeId:"qa",branchId:"qa",roles:[role],permissions },
        tokens:{ accessToken:"fixture",tokenType:"Bearer"},
      }));
    }, { role, permissions });
    await context.route("**/*",route=>{
      const u = new URL(route.request().url());
      if (u.origin !== origin) return route.abort();
      if (!u.pathname.startsWith("/api/v1/")) return route.continue();
      if (route.request().method() !== "GET") return route.fulfill({status:405,json:{success:false}});
      const p=u.pathname.slice("/api/v1".length);
      const data=p==="/pos/catalog"?{branchId:"qa",categories:[],products:[],paymentMethods:[]}:
        p==="/kitchen/orders"?{items:[],hasMore:false}:
        p==="/cash-register/shift"?{id:"qa-shift",status:"OPEN",shiftNumber:1,openingBalance:"0",currentCash:"0",branch:{id:"qa",name:"Fixture"},employee:{id:"qa",firstName:"Fixture"}}:[];
      return route.fulfill({json:{success:true,data}});
    });
    const page=await context.newPage();
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    const loaded=page.waitForResponse(response=>new URL(response.url()).pathname==="/api/v1"+endpoint&&response.ok(),{timeout:45000});
    await page.goto(origin+path,{waitUntil:"domcontentloaded"});
    await loaded;
    assert.deepEqual(errors,[]);
    console.log(path,"loaded data with AbortSignal statics absent");
    await context.close();
  }
} finally { await browser.close(); }
