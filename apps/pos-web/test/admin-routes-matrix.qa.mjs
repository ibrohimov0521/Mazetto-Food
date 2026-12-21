/* global document, localStorage */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const origin=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:3986").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const nav=readFileSync(new URL("../lib/admin-nav.ts",import.meta.url),"utf8");
const paths=[...new Set([...nav.matchAll(/href: "(\/admin\/[^"]+)"/g)].map(match=>match[1]))];
assert.equal(paths.length,31);
const actor={id:"qa",tenantId:"tenant-fixture",branchId:"fixture-branch",membershipId:"fixture-member",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};
const branch={id:"fixture-branch",name:"Sinov",code:"DEMO",isActive:true,acceptsOrders:true};
const products=Array.from({length:36},(_,i)=>({id:"fixture-"+i,code:"DEMO_"+i,name:"Sinov mahsuloti "+i,categoryId:"cat",sellingPrice:"1200000",isAvailable:true,sortOrder:i,variants:[],modifiers:[],category:{id:"cat",name:"Sinov toifasi"}}));
const report={period:{from:"2026-12-20",to:"2026-12-21"},revenue:200000,orderCount:2,averageOrderValue:100000,cancelledOrders:0,timeSeries:{grain:"day",data:[]},branchBreakdown:[],paymentBreakdown:[],shiftBreakdown:[],topProducts:[]};
const browser=await chromium.launch();
function readFixture(path) {
  if(path.endsWith("/auth/me"))return actor;
  if(path.endsWith("/branches"))return [branch];
  if(path.endsWith("/dashboard/summary"))return {todayRevenue:200000,todayOrdersCount:2,averageOrderValue:100000,activeShifts:0};
  if(path.endsWith("/reports/sales"))return report;
  if(path.endsWith("/menu/products"))return products;
  if(path.includes("/menu/products/"))return products.find(product=>path.endsWith("/"+product.id))??null;
  if(path.endsWith("/menu/categories"))return [{id:"cat",code:"FOOD",name:"Sinov toifasi",isActive:true,_count:{products:products.length,children:0}}];
  if(path.endsWith("/staff/directory/options"))return {branches:[branch],roles:[]};
  if(path.endsWith("/staff/directory")||path.endsWith("/customers/directory"))return {items:[],hasMore:false};
  return [];
}
async function setup(width) {
  const ctx=await browser.newContext({viewport:{width,height:820},hasTouch:width<768,isMobile:width<500,serviceWorkers:"block"});
  await ctx.addInitScript(actor=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user:actor,tokens:{accessToken:"qa",tokenType:"Bearer"}})),actor);
  const reads=[];
  await ctx.route("**/*",route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==origin)return route.abort();
    if(!u.pathname.startsWith("/api/v1/"))return route.continue();
    if(req.method()!=="GET")return route.abort();
    reads.push(u.pathname+u.search);
    return route.fulfill({json:{success:true,data:readFixture(u.pathname)}});
  });
  return {ctx,page:await ctx.newPage(),reads};
}
const fails=[];
try {
  for(const width of [320,1440]) {
    const {ctx,page}=await setup(width);
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    try {
      for(const path of paths) {
        errors.length=0;
        try {
          const res=await page.goto(origin+path,{waitUntil:"load",timeout:45000});
          assert.equal(res.status(),200);
          const main=page.locator("main[data-mz-admin-controls]");
          await main.getByRole("heading",{level:1}).first().waitFor({timeout:15000});
          assert.equal(new URL(page.url()).pathname,path);
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
          assert.deepEqual(errors,[]);
          console.log("PASS",width,path);
        } catch(error) {
          fails.push(width+" "+path+" "+String(error?.message??error).split("\n")[0]);
          console.log("FAIL",fails.at(-1),{path:new URL(page.url()).pathname,errors,headings:await page.getByRole("heading").allTextContents()});
        }
      }
    } finally {await ctx.close();}
  }
  assert.deepEqual(fails,[]);
} finally {await browser.close();}
