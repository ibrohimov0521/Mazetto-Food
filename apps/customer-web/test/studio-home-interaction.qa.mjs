/* global document,getComputedStyle,localStorage */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:43758").origin;
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const b=await chromium.launch();
try {
 for(const width of [320,390,430]) for(const locale of ["uz","ru"]) for(const theme of ["light","dark"]) {
  const context=await b.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,reducedMotion:"reduce",serviceWorkers:"block"});
  await context.addInitScript(t=>{localStorage.setItem("mazetto.customer.theme",t);localStorage.setItem("mazetto.customer.splash.seen","1");localStorage.removeItem("mazetto.customer.cart");},theme);
  await context.route("**/*",r=>{const req=r.request(),u=new URL(req.url());return ["GET","HEAD","OPTIONS"].includes(req.method())&&(u.origin===origin||u.hostname==="media.mazettofood.uz")?r.continue():r.abort()});
  const p=await context.newPage();await p.goto(origin+(locale==="ru"?"/ru":"/"));
  await p.locator("[data-category-id]").first().waitFor();
  // Use the mouse-free focus-visible path; preserve initial focus order and explicit native dialog behavior.
  await p.keyboard.press("Tab");
  const focusSelectors=[".mf-studio-hero-action",".mf-studio-search input",".mf-home-search-submit",".mf-studio-campaign-all",".mf-studio-campaign-card",".mf-studio-category"];
  for(const s of focusSelectors){
   const e=p.locator(s).first();await e.focus();assert.ok(await e.evaluate(el=>document.activeElement===el&&el.matches(":focus-visible")),"keyboard focus "+s);
   if(s.endsWith("input")){
    assert.ok(await e.evaluate(el=>el.closest(".mz-motion-search__field").matches(":focus-within")));
    const geom=await e.evaluate(el=>{const c=document.createElement("canvas").getContext("2d"),cs=getComputedStyle(el);c.font=cs.font;return [el.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),c.measureText(el.placeholder).width]});
    assert.ok(geom[1]<=geom[0]+1,"placeholder fits while focused");
   }else {
    const box=await e.boundingBox();assert.ok(box.height>=44&&box.width>=44,s+" touch target");
   }
  }
  for(const link of await p.locator(".mf-studio-category").all()){await link.focus();assert.ok(await link.evaluate(el=>el.matches(":focus-visible")))}
  const toggle=p.locator(".mf-studio-campaign-all").first();await toggle.focus();await p.keyboard.press("Enter");assert.equal(await toggle.getAttribute("aria-expanded"),"true");
  const photo=p.locator(".mf-studio-campaign-card").last();await photo.focus();await p.keyboard.press("Enter");await p.locator("dialog[open]").waitFor();await p.keyboard.press("Escape");await p.locator("dialog[open]").waitFor({state:"hidden"});
  assert.ok(await photo.evaluate(el=>document.activeElement===el),"native photo-dialog focus restored");await toggle.focus();await p.keyboard.press("Enter");
  // A real public product using only isolated browser-local cart state (all POST/PUT/DELETE blocked).
  const card=p.locator('[data-product-card]:has([data-compact-control="add"]:not(:disabled))').first();await card.waitFor({timeout:15000});
  const plus=card.locator('[data-compact-control="add"]'),minus=card.locator('[data-compact-control="step"]'),out=card.locator("output");
  const qtyGeometry=async(n)=>{
   assert.equal(await out.innerText(),String(n));assert.ok(await plus.isVisible()&&await minus.isVisible());
   const a=await plus.boundingBox(),m=await minus.boundingBox();assert.ok(a.height>=44&&a.width>=44&&m.height>=44&&m.width>=44);
   assert.ok(Math.abs(a.width-m.width)<=1&&Math.abs(a.height-m.height)<=1&&Math.abs(a.y-m.y)<=1,"symmetric");
   assert.equal(await minus.isDisabled(),n===0);if(n>0){await minus.focus();assert.ok(await minus.evaluate(e=>e.matches(":focus-visible")))};
   await plus.focus();assert.ok(await plus.evaluate(e=>e.matches(":focus-visible")));
   if(width===390&&process.env.QA_OUT){
    await card.scrollIntoViewIfNeeded();await p.locator("nextjs-portal").evaluateAll(els=>els.forEach(e=>e.remove()));
    await p.waitForTimeout(260);await p.screenshot({path:process.env.QA_OUT+"/studio-qty"+n+"-"+locale+"-"+theme+".png",animations:"disabled"});
   }
  };
  await qtyGeometry(0);await plus.click();await p.waitForFunction(e=>e.textContent==="1",await out.elementHandle());
  const toast=p.locator(".mf-cart-added-toast");await toast.waitFor();assert.equal(await toast.count(),1);await p.waitForTimeout(200); const toastBox=await toast.boundingBox();assert.ok(toastBox.height>=43.5&&toastBox.height<=48.5,"Compact add notice, actual height "+toastBox.height);
  assert.equal(await toast.locator(".mf-cart-added-copy").innerText(),locale==="ru"?"Добавлено в корзину":"Savatga qo‘shildi");
  if(locale==="ru")for(const desc of await p.locator(".mf-product-description").allTextContents())assert.match(desc,/\p{Script=Cyrillic}/u,"Visible RU preview must be localized");
  await qtyGeometry(1);
  for(let n=2;n<=10;n++){await plus.click();await p.waitForFunction(({e,n})=>e.textContent===String(n),{e:await out.elementHandle(),n})}
  await qtyGeometry(10);await minus.click();await p.waitForFunction(e=>e.textContent==="9",await out.elementHandle());
  console.log("PASS",width,locale,theme,"keyboard+focus restoration, 0/1/10 symmetry, 44px controls");
  await context.close();
 }
}finally{await b.close()}
