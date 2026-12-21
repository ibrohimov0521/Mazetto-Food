/* global document, localStorage */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const origin=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:3986").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const widths=(process.env.MAZETTO_QA_WIDTHS??"320,1440").split(",").map(Number);
const themes=(process.env.MAZETTO_QA_THEMES??"light").split(",");
assert.ok(widths.length<=12&&widths.every(width=>Number.isInteger(width)&&width>=320&&width<=1920));
assert.ok(themes.length<=2&&themes.every(theme=>theme==="light"||theme==="dark"));
const nav=readFileSync(new URL("../lib/admin-nav.ts",import.meta.url),"utf8");
const paths=[...new Set([...nav.matchAll(/href: "(\/admin\/[^"]+)"/g)].map(match=>match[1]))];
assert.equal(paths.length,31);
const targetPaths=process.env.MAZETTO_QA_ADMIN_MATCH
  ? paths.filter(path=>new RegExp(process.env.MAZETTO_QA_ADMIN_MATCH).test(path))
  : paths;
assert.ok(targetPaths.length>0);
const actor={id:"qa",tenantId:"tenant-fixture",branchId:"fixture-branch",membershipId:"fixture-member",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};
const branch={id:"fixture-branch",name:"Sinov",code:"DEMO",isActive:true,acceptsOrders:true};
const products=Array.from({length:36},(_,i)=>({id:"fixture-"+i,code:"DEMO_"+i,name:"Sinov mahsuloti "+i,categoryId:"cat",sellingPrice:"1200000",isAvailable:true,sortOrder:i,variants:[],modifiers:[],category:{id:"cat",name:"Sinov toifasi"}}));
const report={
  period:{from:"2026-12-20",to:"2026-12-21",timezone:"Asia/Tashkent",preset:"today"},
  salesRule:{basis:"Sinov muvaffaqiyatli to‘lovlari",paymentStatuses:["PAID"],orderStatuses:["COMPLETED"],excludedOrderStatuses:["CANCELLED"]},
  revenue:"200000",totalSales:"200000",orderCount:2,averageOrderValue:"100000",cashSales:"200000",cardSales:"0",cancelledOrders:0,
  refundHandling:{supported:false,amount:null,note:"Sinov hisoboti."},
  timeSeries:{grain:"day",data:[]},branchBreakdown:[],paymentBreakdown:[],sourceBreakdown:[],cashierBreakdown:[],shiftBreakdown:[],topProducts:[],categorySales:[],
  limitations:{categorySales:"Sinov toifalari.",onlinePayments:"Sinov to‘lovlari."},
};
const browser=await chromium.launch();
function readFixture(path) {
  if(path.endsWith("/auth/me"))return actor;
  if(path.endsWith("/branches"))return [branch];
  if(path.endsWith("/dashboard/summary"))return {todayRevenue:200000,todayOrdersCount:2,averageOrderValue:100000,activeShifts:0};
  if(path.endsWith("/reports/sales"))return report;
  if(path.endsWith("/audit-logs/facets"))return {actions:[],entities:[]};
  if(path.endsWith("/kitchen/orders"))return {items:[],hasMore:false,limit:50};
  if(path.endsWith("/tv-devices/admin"))return {devices:[]};
  if(path.endsWith("/system/health-metrics"))return {
    status:"ok",checkedAt:"2026-12-21T00:00:00.000Z",database:{status:"ok"},redis:{status:"ready"},
    dependencies:{geocoding:{status:"ready"},media:{status:"ready"}},
    operations:{deadPrintJobs:0,staleDevices:0,deviceStaleAfterMinutes:15},
    cors:{source:"default",originCount:1,fingerprint:"fixture-only"},
    backup:{status:"not_configured",verifiedAt:null,archiveName:null,bytes:null,archiveEntries:null,verification:null,restoreTested:false},
  };
  if(path.endsWith("/customers/telegram-statistics"))return {
    linkedCustomers:2,totalBotUsers:2,botUsers:2,activeBotUsers30Days:1,blockedBotUsers:0,
    unknownBotUserStatus:0,telegramOrders:3,recentOrders:2,recentPaidAmount:"10000",recentStatuses:[],
  };
  if(path.endsWith("/homepage/sections"))return {sections:{recommended:[products[0].id]},
    categories:[{id:"cat",name:"Sinov toifasi"}],products};
  if(path.endsWith("/homepage/telegram-campaigns/queue"))return {
    paused:false,pending:0,processing:0,sent:0,failed:0,skipped:0,cancelled:0,uncertain:0,
  };
  if(path.endsWith("/menu/products"))return products;
  if(path.includes("/menu/products/"))return products.find(product=>path.endsWith("/"+product.id))??null;
  if(path.endsWith("/menu/categories"))return [{id:"cat",code:"FOOD",name:"Sinov toifasi",isActive:true,_count:{products:products.length,children:0}}];
  if(path.endsWith("/staff/directory/options"))return {branches:[branch],roles:[]};
  if(path.endsWith("/staff/directory")||path.endsWith("/customers/directory"))return {items:[],hasMore:false};
  return [];
}
async function setup(width,theme) {
  const ctx=await browser.newContext({viewport:{width,height:820},hasTouch:width<768,isMobile:width<500,serviceWorkers:"block"});
  await ctx.addInitScript(({actor,theme})=>{
    localStorage.setItem("mazetto.staff.appearance",theme);
    localStorage.setItem("mazetto.auth.session",JSON.stringify({user:actor,tokens:{accessToken:"qa",tokenType:"Bearer"}}));
  },{actor,theme});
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
  for (const theme of themes) for (const width of widths) {
    const {ctx,page}=await setup(width,theme);
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    const consoleErrors=[];
    page.on("console",entry=>{ if(entry.type()==="error") consoleErrors.push(entry.text()); });
    try {
      for(const path of targetPaths) {
        errors.length=0;
        consoleErrors.length=0;
        try {
          const res=await page.goto(origin+path,{waitUntil:"load",timeout:45000});
          assert.equal(res.status(),200);
          const main=page.locator("main[data-mz-admin-controls]");
          await main.getByRole("heading",{level:1}).first().waitFor({timeout:15000});
          if(path==="/admin/telegram") await page.getByText("Buyurtmalar holati",{exact:true}).waitFor({timeout:5000});
          if(path==="/admin/homepage") await page.getByText("Slaydlar",{exact:true}).waitFor({timeout:5000});
          if(path==="/admin/system-health") await page.getByText("Xizmatlar holati",{exact:true}).waitFor({timeout:5000});
          assert.equal(new URL(page.url()).pathname,path);
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
          assert.deepEqual(errors,[]);
          assert.equal(await page.evaluate(()=>document.documentElement.dataset.mzTheme),theme);
          console.log("PASS",width,theme,path);
        } catch(error) {
          fails.push(width+" "+theme+" "+path+" "+String(error?.message??error).split("\n")[0]);
          console.log("FAIL",fails.at(-1),{path:new URL(page.url()).pathname,errors,
            consoleErrors:consoleErrors.slice(0,8),headings:await page.getByRole("heading").allTextContents()});
        }
      }
    } finally {await ctx.close();}
  }
  assert.deepEqual(fails,[]);
} finally {await browser.close();}
