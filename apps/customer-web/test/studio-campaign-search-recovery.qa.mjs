/* global document, getComputedStyle */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.argv[2] ?? "http://127.0.0.1:43763").origin;
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser = await chromium.launch();
const allowed = r => ["GET", "HEAD", "OPTIONS"].includes(r.request().method());
try {
 for (const locale of ["uz","ru"]) {
  const homePath=locale==="ru"?"/ru":"/",menuPath=locale==="ru"?"/ru/menu":"/menu";
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,colorScheme:locale==="ru"?"dark":"light",serviceWorkers:"block",reducedMotion:"reduce"});
  await context.route("**/*",r=>allowed(r)?r.continue():r.abort());
  const page=await context.newPage();await page.goto(base+homePath);
  const art=page.locator(".mf-studio-campaign-card").first().locator(".mf-studio-campaign-art img");
  await art.evaluate(el=>el.decode());
  const raw=await art.evaluate(el=>new URL(el.currentSrc).searchParams.get("url")??el.currentSrc);
  assert.ok(raw);
  await context.close();

  const failed=await browser.newContext({viewport:{width:390,height:844},isMobile:true,colorScheme:locale==="ru"?"dark":"light",serviceWorkers:"block",reducedMotion:"reduce"});
  await failed.route("**/*",r=>{const u=new URL(r.request().url());if(u.searchParams.get("url")===raw||u.href===raw)return r.abort();return allowed(r)?r.continue():r.abort()});
  const f=await failed.newPage();await f.goto(base+homePath);
  const card=f.locator(".mf-studio-campaign-card").first(),fallback=card.locator(".mf-studio-campaign-fallback");
  await fallback.waitFor();assert.equal(await fallback.getAttribute("aria-hidden"),"true");
  const shape=await card.evaluate(el=>{const art=el.querySelector(".mf-studio-campaign-art"),f=art.querySelector(".mf-studio-campaign-fallback"),a=art.getBoundingClientRect(),b=f.getBoundingClientRect();return {text:f.textContent.trim(),width:a.width,height:a.height,contained:b.top>=a.top-1&&b.bottom<=a.bottom+1&&b.left>=a.left-1&&b.right<=a.right+1,mark:getComputedStyle(f.querySelector(".mf-studio-campaign-fallback-mark")).backgroundImage}});
  assert.ok(shape.contained&&shape.width>60&&shape.height>60&&shape.text===""&&shape.mark.includes("header-logo.webp"));
  const other=f.locator(".mf-studio-campaign-card").nth(1).locator("img");await other.evaluate(el=>el.decode());
  if(process.env.QA_OUT)await f.screenshot({path:process.env.QA_OUT+"/campaign-fallback-"+locale+".png"});
  await failed.close();

  for(const prefilled of [false,true]){
   const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,serviceWorkers:"block",reducedMotion:"reduce"});
   let release;let held=0;const gate=new Promise(resolve=>{release=resolve});
   await ctx.route("**/*",async r=>{if(!allowed(r))return r.abort();const u=new URL(r.request().url());if(u.origin===base&&u.pathname.startsWith("/_next/")&&u.pathname.endsWith(".js")){held++;await gate;}return r.continue()});
   const p=await ctx.newPage();
   try {
    await p.goto(base+menuPath+(prefilled?"?q=Lavash":""),{waitUntil:"commit"});
    const field=p.getByRole("searchbox");await field.waitFor();
    assert.equal(await field.getAttribute("data-menu-search-ready"),"false");
    const first=p.locator("[data-product-card] .mf-product-title").first();await first.waitFor();
    const title=(await first.textContent()).trim(),typed=prefilled?"":title;
    await field.fill(typed);assert.equal(await field.inputValue(),typed);
    assert.ok(held>0,"JavaScript deliberately held before user typing");
    release();
    await p.waitForFunction(()=>document.querySelector("input[data-menu-search-ready]")?.getAttribute("data-menu-search-ready")==="true",undefined,{timeout:15000});
    assert.equal(await field.inputValue(),typed,"Early edit survives hydration");
    if(!prefilled){await p.waitForFunction(t=>{const names=[...document.querySelectorAll("[data-product-card] .mf-product-title")].map(n=>n.textContent.trim());return names.length>0&&names.every(n=>n.toLowerCase().includes(t.toLowerCase()))},title,{timeout:15000});}
    else {assert.ok(await p.locator("[data-product-card]").count()>1,"Cleared prefill restores full list");assert.ok(!new URL(p.url()).searchParams.has("q"),"Cleared prefill removed from URL")}
    console.log("PASS",locale,prefilled?"early prefill clear":"early typed search","fallback and hydration");
   }finally{release();await ctx.close();}
  }
 }
}finally{await browser.close()}
