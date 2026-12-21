/* global document, localStorage, sessionStorage, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin = new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:3986").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const actor={id:"qa-owner",tenantId:"t",membershipId:"m",branchId:"b",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};
const products=Array.from({length:36},(_,i)=>({id:"fixture-"+i,code:"DEMO_"+i,name:"Sinov mahsuloti "+i,categoryId:"cat",sellingPrice:"1200000",isAvailable:true,sortOrder:i,variants:[],modifiers:[],category:{id:"cat",name:"Sinov toifasi"}}));
const staff={id:"staff-fixture",email:"fixture@example.invalid",displayName:"QA xodim",isActive:true,roles:[],employee:null};
const searchNeedle="QA xodim";
const browser=await chromium.launch();
try {
  for(const width of [390,1440]) {
    const ctx=await browser.newContext({viewport:{width,height:730},serviceWorkers:"block",isMobile:width<500});
    await ctx.addInitScript(actor=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user:actor,tokens:{accessToken:"qa",tokenType:"Bearer"}})),actor);
    await ctx.route("**/*",route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==origin)return route.abort();
      if(!u.pathname.startsWith("/api/v1/"))return route.continue();
      if(req.method()!=="GET")return route.abort();
      const p=u.pathname;
      const data=p.endsWith("/auth/me")?actor:p.endsWith("/staff/directory")?{items:[staff],hasMore:false}:
        p.endsWith("/staff/directory/options")?{roles:[],branches:[]}:p.endsWith("/staff/staff-fixture")?staff:
        p.endsWith("/menu/products")?products:p.includes("/menu/products/")?products.find(item=>p.endsWith("/"+item.id)):
        p.endsWith("/menu/categories")?[{id:"cat",code:"FOOD",name:"Sinov",isActive:true,_count:{products:36,children:0}}]:[];
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/admin/products");
    const search=page.getByRole("searchbox",{name:"Mahsulotlarni qidirish"});
    await search.fill("Sinov mahsuloti");
    if(width<768) await page.getByRole("button",{name:/Yana ko‘rsatish/}).click();
    const item=page.locator('main a[href="/admin/products/fixture-30"]').filter({visible:true}).first();
    await item.scrollIntoViewIfNeeded({timeout:20000});
    const oldScroll=await page.evaluate(()=>window.scrollY);
    assert.ok(oldScroll>100);
    await item.click();
    await page.waitForURL(origin+"/admin/products/fixture-30");
    const path=page.getByRole("navigation",{name:"Sahifa yo‘li"});
    await path.getByRole("link",{name:"Mahsulotlar",exact:true}).click();
    await page.waitForURL(origin+"/admin/products");
    await page.waitForFunction(previous=>Math.abs(window.scrollY-previous)<10,oldScroll,{timeout:6000});
    assert.equal(await search.inputValue(),"Sinov mahsuloti");
    await item.waitFor();
    // A personal search survives this client-side detail round trip, but is absent from tab storage.
    await page.goto(origin+"/admin/staff");
    const staffSearch=page.locator("main input[type=search]").first();
    await staffSearch.waitFor();
    const query=page.waitForRequest(r=>new URL(r.url()).searchParams.get("search")===searchNeedle);
    await staffSearch.fill(searchNeedle);
    await query;
    await page.locator('main a[href="/admin/staff/staff-fixture"]').filter({visible:true}).first().click();
    await page.waitForURL(origin+"/admin/staff/staff-fixture");
    await path.getByRole("link",{name:"Xodimlar",exact:true}).click();
    await page.waitForURL(origin+"/admin/staff");
    await page.waitForFunction(needle=>document.querySelector("main input[type=search]")?.value===needle,searchNeedle);
    assert.equal(await page.evaluate(needle=>Object.values(sessionStorage).some(value=>value.includes(needle)),searchNeedle),false);
    console.log(width,"product search + scroll and staff query restored; staff search not written to tab storage");
    await ctx.close();
  }
} finally {await browser.close();}
