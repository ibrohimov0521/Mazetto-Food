/* global document */
import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3531");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
(async()=>{
 const b=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {})});
 try{
 const pg=await b.newPage({viewport:{width:390,height:844}}); const url=new URL("/login",base).href; let writes=0;
 pg.on("request",r=>{if(!["GET","HEAD","OPTIONS"].includes(r.method())&&r.url().includes("/api/v1")) writes++});
 let blocked=true,misses=0;
 await pg.route("**/_next/static/**/*.js",route=>{if(blocked){misses++;return route.fulfill({status:404,body:"Fixture missing JS"})}return route.continue()});
 await pg.clock.install();
 assert.equal((await pg.goto(url,{waitUntil:"load"})).status(),200);
 assert.ok(misses>0);
 assert.equal(await pg.locator('html').getAttribute('data-mz-panel-ready'),null);
 await pg.clock.fastForward(16000);
 await pg.getByRole("heading",{name:"Panel hali yuklanmadi"}).waitFor();
 assert.equal(await pg.getByText("MZ-UI-START",{exact:false}).isVisible(),true);
 blocked=false;
 const nav=pg.waitForNavigation();
 await pg.getByRole("button",{name:"Sahifani qayta yuklash"}).click();
 assert.equal((await nav)?.status(),200);
 await pg.waitForFunction(()=>document.documentElement.dataset.mzPanelReady==="true");
 await pg.clock.fastForward(16000);
 assert.equal(await pg.locator('#mz-startup-fallback').isVisible(),false);
 assert.equal(writes,0);
 console.log("PASS Next production HTML warns after " + misses + " failed initial JS requests; explicit retry after restoring assets hydrates and hides warning; no API writes");
 const css=await b.newPage();
 await css.route("**/_next/static/**/*.css",route=>route.fulfill({status:404,body:"Fixture missing CSS"}));
 await css.goto(url,{waitUntil:"load"});
 await css.waitForFunction(()=>document.documentElement.dataset.mzPanelReady==="true");
 console.log("PASS missing CSS still permits the app to hydrate; visual degradation remains");
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
