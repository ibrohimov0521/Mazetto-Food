/* global document, getComputedStyle, localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.env.POS_WEB_URL??"http://127.0.0.1:3981").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const user={id:"qa",employeeId:"emp",branchId:"b",tenantId:"t",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};
const shift={id:"qa-shift",branchId:"b",employeeId:"emp",branch:{id:"b",name:"Sinov"},employee:{id:"emp",firstName:"Sinov"},
  shiftNumber:64,status:"OPEN",openedAt:"2026-12-20T10:00:00Z",openingBalance:"0",currentBalance:"0",
  expectedCash:"0",salesTotal:"1200000",cashTotal:"0",terminalTotal:null,clickTotal:"1200000",orderCount:1};
const params="view=archive&status=CLOSED&branchId=b&from=2026-12-14&to=2026-12-19&offset=25";
const browser=await chromium.launch();
try {
  for(const width of [320,390,1440]){
    const ctx=await browser.newContext({viewport:{width,height:820},serviceWorkers:"block",isMobile:width<500});
    await ctx.addInitScript(user=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user,tokens:{accessToken:"qa",tokenType:"Bearer"}})),user);
    await ctx.route("**/*",route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==origin)return route.abort();
      if(!u.pathname.startsWith("/api/v1/"))return route.continue();
      if(req.method()!=="GET")return route.abort();
      const data=u.pathname.endsWith("/auth/me")?user:u.pathname.endsWith("/cash-register/shift")?shift:
        u.pathname.endsWith("/cash-register/shifts/qa-shift")?shift:u.pathname.endsWith("/shifts")?[shift]:
        u.pathname.endsWith("/branches")?[{id:"b",name:"Sinov"}]:[];
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/shift");
    const summary=page.getByRole("region",{name:"Smena to'lovlari"});
    await summary.getByText("Jami savdo tushumi",{exact:true}).waitFor({timeout:20000});
    const zero=summary.locator("[data-shift-amount=known]").filter({has:page.getByText("Naqd",{exact:true})}).locator("strong");
    const unknown=summary.locator("[data-shift-amount=unknown]").filter({has:page.getByText("Karta",{exact:true})}).locator("strong");
    assert.equal((await zero.innerText()).replace(/\D/g,""),"0");
    assert.equal(await unknown.innerText(),"—");
    assert.equal(await zero.evaluate(el=>getComputedStyle(el).fontVariantNumeric),"tabular-nums");
    assert.equal(await zero.evaluate(el=>getComputedStyle(el).textAlign),"end");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR && width===390)await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/shift-mobile.png"});
    await page.goto(origin+"/admin/shifts/history?"+params+"&shiftId=qa-shift");
    const back=page.getByRole("link",{name:"Smenalar ro'yxati",exact:true});
    await back.waitFor();
    assert.equal(await back.getAttribute("href"),"/admin/shifts?"+params);
    await back.click();
    await page.waitForURL(origin+"/admin/shifts?"+params);
    console.log(width,"shift zero/unknown, wide sum and archived-list filters retained");
    await ctx.close();
  }
} finally {await browser.close();}
