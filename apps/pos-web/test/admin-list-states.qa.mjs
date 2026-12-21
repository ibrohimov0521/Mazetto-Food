/* global document, localStorage, navigator, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3979").origin;
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch();
try {
  for (const [width,height,theme] of [[320,720,"dark"],[390,844,"light"],[768,820,"dark"],[1440,900,"light"]]) {
    const context = await browser.newContext({viewport:{width,height},hasTouch:width<768,isMobile:width<500,serviceWorkers:"block"});
    const actor = {id:"qa-admin",tenantId:"fixture",membershipId:"member",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};
    await context.addInitScript(({actor,theme})=>{
      localStorage.setItem("mazetto.staff.appearance",theme);
      localStorage.setItem("mazetto.auth.session",JSON.stringify({user:actor,tokens:{accessToken:"fixture",tokenType:"Bearer"}}));
    },{actor,theme});
    let mode = "empty";
    const writes = [];
    let customerChannel = null;
    await context.route("**/*",route=>{
      const request=route.request(), url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/api/v1/"))return route.continue();
      const p=url.pathname;
      if(p.endsWith("/auth/refresh") && request.method()==="POST") return route.fulfill({
        json:{success:true,data:{user:actor,tokens:{accessToken:"fixture",tokenType:"Bearer"}}}
      });
      if(p.endsWith("/devices/heartbeat") && request.method()==="POST") return route.fulfill({json:{success:true,data:{}}});
      if(request.method()!=="GET"){writes.push(request.method()+" "+p);return route.abort();}
      if(p.endsWith("/customers/directory"))customerChannel=url.searchParams.get("channel");
      if(mode==="failure"&&(p.endsWith("/customers/directory")||p.endsWith("/orders")))return route.fulfill({status:503,json:{success:false,error:{message:"Sinov server xatosi"}}});
      return route.fulfill({json:{success:true,data:p.endsWith("/auth/me")?actor:p.endsWith("/customers/directory")?{items:[],hasMore:false}:p.endsWith("/customers/statistics")?{customers:0}:[]}});
    });
    const page=await context.newPage();
    await page.goto(origin+"/admin/orders");
    const absent=page.getByText("Hali buyurtmalar yo‘q.",{exact:true});
    const absentDesktop=page.getByText("Hali buyurtmalar yo‘q",{exact:true});
    await (width<768?absent:absentDesktop).waitFor();
    assert.equal(await page.getByRole("button",{name:"Keyingi",exact:true}).count(),0);
    const breadcrumb=page.getByRole("navigation",{name:"Sahifa yo‘li"});
    assert.equal(await breadcrumb.getByText("Buyurtmalar",{exact:true}).count(),1);
    mode="failure";
    await page.getByRole("button",{name:"Yangilash",exact:true}).click();
    const alert=page.getByRole("alert").filter({hasText:"Sinov server xatosi"});
    await alert.waitFor();
    assert.equal(await (width<768?absent:absentDesktop).isVisible(),false);
    await page.evaluate(()=>{
      Object.defineProperty(navigator,"onLine",{configurable:true,value:false});
      window.dispatchEvent(new Event("offline"));
    });
    await page.getByRole("alert").filter({hasText:"Internet aloqasi uzildi"}).waitFor();
    await page.evaluate(()=>{
      Reflect.deleteProperty(navigator,"onLine");
      window.dispatchEvent(new Event("online"));
    });
    await alert.waitFor();
    mode="empty";
    await page.goto(origin+"/admin/customers");
    await page.getByText("Mijoz yo'q",{exact:true}).waitFor();
    if(width<768){
      await page.getByRole("button",{name:"Filtr",exact:true}).click();
      const sheet=page.getByRole("dialog",{name:"Mijoz filtrlari"});
      await sheet.waitFor();
      assert.equal(await sheet.evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      await sheet.getByRole("combobox",{name:"Kanal"}).click();
      await sheet.getByRole("option",{name:"Telegram",exact:true}).click();
      await sheet.getByRole("button",{name:"Tayyor",exact:true}).click();
      await page.getByRole("button",{name:"Filtr (1)",exact:true}).waitFor();
      await page.getByText("Mijoz topilmadi",{exact:true}).waitFor();
      assert.equal(customerChannel,"TELEGRAM");
    }
    assert.equal(await page.getByRole("button",{name:"Keyingi",exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1),true);
    assert.deepEqual(writes,[],"No fixture business writes");
    console.log("ADMIN_LIST_PASS",width,theme);
    await context.close();
  }
} finally { await browser.close(); }
