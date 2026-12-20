// Run against the three local Next apps; requests are fulfilled with synthetic data.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
function localOrigin(env, port) {
  const value = new URL(process.env[env] || "http://127.0.0.1:" + port);
  assert.equal(value.protocol, "http:");
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(value.hostname), "Fixture servers must be local");
  return value.origin;
}
const base = {
  web: localOrigin("MAZETTO_QA_WEB_URL", 3333),
  pos: localOrigin("MAZETTO_QA_POS_URL", 3334),
  platform: localOrigin("MAZETTO_QA_PLATFORM_URL", 3335),
};
const browser = await chromium.launch();
const screenshotDir = process.env.MAZETTO_QA_SCREENSHOTS_DIR;
async function screenshot(page, name) {
  if (!screenshotDir) return;
  await mkdir(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, name) });
}
const user = {id:"qa-admin",email:"qa@example.test",name:"QA Admin",roles:["SUPER_ADMIN"],permissions:["*"]};
const customer={id:"customer-fixture", name:"Sinov Mijoz", phone:"+998000000000", bonusBalance:"0", createdAt:"2026-12-20T00:00:00Z"};
const requests=[];
const tag = "tactile";
async function make(width, reducedMotion="no-preference", account=user) {
  const page=await browser.newPage({viewport:{width,height:844},hasTouch:width<700,reducedMotion,serviceWorkers:"block"});
  await page.addInitScript(({user,tag}) => {
    localStorage.setItem("mazetto.auth.session", JSON.stringify({user,tokens:{accessToken:tag,refreshToken:tag,tokenType:"Bearer"}}));
    localStorage.setItem("mazetto.telegram.locale","uz");
  },{user:account,tag});
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname==="telegram.org") return route.fulfill({contentType:"application/javascript",body:'window.Telegram={WebApp:{initData:"qa",ready(){},expand(){}}};'});
    if (!Object.values(base).includes(url.origin)) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    requests.push(url.pathname+url.search);
    let data={categories:[],products:[],branches:[],items:[],orders:[],total:0};
    if (url.pathname.includes("session") && !url.pathname.includes("catalog")) data={customer:null,linked:false,firstName:"QA"};
    if (url.pathname.endsWith("/auth/me")) data=account;
    if (url.pathname.includes("/kitchen/orders")) data=[];
    if (url.pathname.endsWith("/customers/directory")) data={items:[customer],hasMore:false};
    if (url.pathname.endsWith("/customers/statistics")) data={customers:1,onlineOrders:0,bonusLiability:"0"};
    return route.fulfill({json:{success:true,data}});
  });
  return page;
}
async function press(page, locator, reduced=false) {
  await locator.scrollIntoViewIfNeeded();
  const box=await locator.boundingBox();
  assert.ok(box && box.width>12 && box.height>12);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  try {
    await page.waitForFunction(([node,expected]) => getComputedStyle(node).translate===expected,[await locator.elementHandle(),reduced?"0px":"0px 1px"],{timeout:1500});
  } finally { await page.mouse.up(); }
}
try {
 for (const width of [320,390,1440]) {
   const page=await make(width);
   await page.goto(base.web+"/telegram",{timeout:45000});
   const search=page.locator("[data-mz-search] input").first();
   await search.waitFor({timeout:30000}); await search.fill("demo");
   const clear=page.locator("[data-mz-search] button").first();
   assert.ok((await clear.boundingBox()).width>=44);
   await press(page, clear);
   assert.equal(await search.inputValue(),"");
   if (width===390) await screenshot(page, "01-mini-app.png");
   await page.close();
 }
 for (const width of [320,390,1440]) {
   const page=await make(width);
   await page.goto(base.web+"/ru/menu",{timeout:45000});
   const search=page.locator(".mf-menu-search input");
   await search.waitFor({timeout:30000}); await search.fill("demo");
   const clear=page.locator(".mf-menu-search-clear");
   assert.ok((await clear.boundingBox()).width>=44);
   if (width===390) await screenshot(page, "02-web.png");
   await press(page, clear); assert.equal(await search.inputValue(),"");
   await page.close();
 }
 for (const width of [390,1440]) {
   const page=await make(width);
   await page.goto(base.pos+"/admin/customers",{timeout:45000});
   await page.getByText(customer.name,{exact:true}).filter({visible:true}).first().waitFor({timeout:30000});
   const query=page.getByRole("searchbox",{name:"Mijozlar bazasidan qidirish"});
   await Promise.all([page.waitForResponse(r=>r.url().includes("directory?")&&r.url().includes("search=sinov")),query.fill("sinov")]);
   const filter=page.getByText(/^Kanal filtri/).first();
   if (!(await page.locator("[data-mz-aligned-select]").first().isVisible())) await filter.click();
   const select=page.locator("[data-mz-aligned-select]").first();
   await press(page,select);
   await page.getByRole("listbox").waitFor();
   await Promise.all([page.waitForResponse(r=>r.url().includes("directory?")&&r.url().includes("channel=TELEGRAM")),page.getByRole("option",{name:"Telegram",exact:true}).click()]);
   assert.equal(await select.getAttribute("aria-expanded"),"false");
   assert.match(await select.textContent(), /Telegram/);
   if (width===390) await screenshot(page, "03-admin.png");
   await page.close();
 }
 const kitchen=await make(390,"no-preference",{...user,roles:["KITCHEN"],branchId:"fixture-branch",employeeId:"fixture-employee"});
 await kitchen.goto(base.pos+"/kitchen/history",{timeout:45000});
 const sort=kitchen.getByRole("combobox",{name:"Saralash tartibi"});
 await press(kitchen,sort);
 await Promise.all([kitchen.waitForResponse(r=>r.url().includes("/kitchen/orders/history?")&&r.url().includes("sort=oldest")),kitchen.getByRole("option",{name:"Eski avval",exact:true}).click()]);
 assert.match(await sort.textContent(),/Eski avval/);
 await screenshot(kitchen, "06-sorting.png");
 await kitchen.close();
 const page=await make(390,"reduce");
 await page.goto(base.platform+"/login",{timeout:45000});
 const login=page.locator("button[type=submit]");
 await login.waitFor();
 await press(page,login,true);
 await screenshot(page, "04-owner-console.png");
 assert.ok(requests.some(r=>r.includes("search=sinov")));
 console.log("Web, Telegram, Admin and platform control interactions verified.");
} finally { await browser.close(); }
