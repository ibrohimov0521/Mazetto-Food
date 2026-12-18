/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3497");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {});
const shift = { id: "shift-demo", shiftNumber: 53, branchId: "demo", status: "OPEN", openedAt: "2026-12-18T06:10:22Z", openingBalance: "0", branch: {id:"demo",name:"Sinov filial"} };
const order = { id: "test-order", version: 1, shiftId:"shift-demo", orderNumber:"TG-SINOV", status:"READY", paymentStatus:"PENDING", source:"TELEGRAM", type:"TAKEAWAY", createdAt:"2026-12-18T06:10:22Z", total:"30000", items:[], payments:[] };
const catalog = { branchId:"demo", categories:[], products:[], paymentMethods:[{code:"CASH",name:"Naqd"}], tables:[] };
const scenarios = [
  { href:"/pos", routes:{"/pos/catalog":{...catalog,categories:null}}, message:"Katalog ma'lumoti to'liq emas. Yangilab ko'ring." },
  { href:"/pos/payment", routes:{"/orders":[{...order,payments:[null]}]}, message:"Buyurtma ma'lumoti to'liq emas. Yangilab ko'ring." },
  { href:"/pos/history", routes:{"/cash-register/shift/shift-demo/orders":[{...order,items:null}]}, message:"Buyurtmalar tarixi to'liq kelmadi. Yangilab ko'ring." },
  { href:"/courier", routes:{"/courier/orders":[null]}, message:"Kuryer buyurtmalari to'liq kelmadi. Yangilab ko'ring." },
];
try {
  for (const scenario of scenarios) {
    const context=await browser.newContext({userAgent:"Mozilla/5.0 MAZETTO-Desktop/0.2.26"});
    try {
      await context.addInitScript(() => localStorage.setItem("mazetto.auth.session", JSON.stringify({
        user:{id:"fixture-user",branchId:"demo",employeeId:"fixture-employee",roles:["CASHIER","COURIER"],permissions:["POS_USE","SHIFT_VIEW_OWN","ORDER_VIEW","PAYMENT_CREATE","COURIER_DELIVERY_VIEW"]},
        tokens:{accessToken:"fixture",tokenType:"Bearer"},
      })));
      let fixtureRead = false;
      let writes = 0;
      await context.route("**/api/v1/**", (route) => {
        if (route.request().method() !== "GET") {
          const writePath = new URL(route.request().url()).pathname;
          if (!writePath.includes("/realtime/") && !writePath.endsWith("/devices/heartbeat")) writes++;
          return route.fulfill({status:405,json:{success:false}});
        }
        const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1/,"");
        const defaults = {
          "/pos/catalog":catalog,
          "/cash-register/shift":shift,
          "/cash-register/shifts":[shift],
          "/cash-register/shifts/shift-demo":shift,
          "/cash-register/shift/shift-demo/orders":[order],
          "/orders":[order],
          "/payments/methods":catalog.paymentMethods,
          "/cash-register/courier-shift":null,
        };
        const overridden = Object.hasOwn(scenario.routes,path);
        fixtureRead ||= overridden;
        return route.fulfill({json:{success:true,data:overridden ? scenario.routes[path] : (Object.hasOwn(defaults,path) ? defaults[path] : [])}});
      });
      const page=await context.newPage();
      const errors=[];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(new URL(scenario.href,base).href);
      if (process.env.QA_BASELINE === "1") {
        if (!errors.length) await page.waitForEvent("pageerror", { timeout: 15000 }).catch((error) => {if (!errors.length) throw error;});
        assert.ok(errors.length);
        console.log("REPRODUCED",scenario.href,errors[0]);
      } else {
        if (scenario.href === "/courier") await page.getByText("Yetkazish navbatida xato",{exact:true}).waitFor();
        await page.getByText(scenario.message,{exact:false}).waitFor({timeout:15000,state:scenario.href === "/courier" ? "attached" : "visible"}).catch(async (error) => {throw new Error(scenario.href+": "+(errors.join("; ") || error.message)+" PAGE: "+(await page.locator("body").innerText()).slice(0,1400));});
        assert.deepEqual(errors,[]);
        if (scenario.href === "/pos/payment") assert.equal(await page.getByRole("button",{name:/Tasdiqlashga/}).count(),0);
        console.log("PASS",scenario.href, "localized retry and no crash");
      }
      assert.equal(fixtureRead,true);
      assert.equal(writes,0);
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
