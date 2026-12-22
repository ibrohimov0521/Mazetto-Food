/* global document,window */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const base=new URL(process.argv[2]??"http://127.0.0.1:43768").origin;
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser=await chromium.launch();
let failedImageSource;
try {
 for(const width of [390,1440]) {
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390,reducedMotion:"reduce",serviceWorkers:"block"});
  await context.route("**/*",r=>["GET","HEAD","OPTIONS"].includes(r.request().method())?r.continue():r.abort());
  const p=await context.newPage();await p.goto(base+"/ru",{waitUntil:"domcontentloaded"});
  const cards=p.locator("[data-product-card]");const first=cards.first(),last=cards.last();await first.waitFor();await first.locator(".mf-product-media img").evaluate(el=>el.decode());
  assert.equal(await first.locator(".mf-product-media img").getAttribute("loading"),"eager");
  assert.equal(await cards.nth(1).locator(".mf-product-media img").getAttribute("loading"),"eager");
  await cards.nth(1).locator(".mf-product-media img").evaluate(el=>el.decode());
  if(width===390) failedImageSource=await cards.nth(1).locator(".mf-product-media img").evaluate(el=>new URL(el.currentSrc).searchParams.get("url"));
  assert.ok(await cards.count()>5);await p.waitForTimeout(400);
  const before=await p.evaluate(()=>({total:document.querySelectorAll("[data-product-card]").length,rendered:document.querySelectorAll("[data-product-card] .mf-product-media img").length,viewport:window.innerHeight}));
  const far=await last.boundingBox();assert.ok(far.y>before.viewport+280,"Selected offscreen image");
  assert.equal(await last.locator(".mf-product-media img").count(),0,"Far image must not mount or download at initial display");
  await last.scrollIntoViewIfNeeded();const loaded=last.locator(".mf-product-media img");await loaded.waitFor();await loaded.evaluate(el=>el.decode());
  assert.ok(await loaded.evaluate(el=>el.complete&&el.naturalWidth>0));
  console.log("PASS",width,"initial mounted product images",before.rendered,"/",before.total,"far image loaded on approach");
  await context.close();
 }
 // The production image can fail before hydration. Its native handler must
 // recover the existing SSR element without a second download.
 assert.ok(failedImageSource,"Expected optimized source in snapshot");
 const failedContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,serviceWorkers:"block",reducedMotion:"reduce"});
 let failures=0;
 await failedContext.route("**/*",r=>{const u=new URL(r.request().url());if(u.searchParams.get("url")===failedImageSource){failures++;return r.abort()}return ["GET","HEAD","OPTIONS"].includes(r.request().method())?r.continue():r.abort()});
 const failedPage=await failedContext.newPage();await failedPage.goto(base+"/ru",{waitUntil:"domcontentloaded"});
 const failedCard=failedPage.locator("[data-product-card]").nth(1);
 await failedCard.getByText("Rasm tayyorlanmoqda").waitFor();
 assert.equal(failures,1,"Missing SSR image is handled without retrying the same URL");
 await failedContext.close();
 console.log("PASS early image failure recovery without duplicate fetch");
}finally{await browser.close();}
