/* global document,window,getComputedStyle,localStorage */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:43758").origin;
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser=await chromium.launch();
const colors=(s)=>s.match(/[\d.]+/g).slice(0,3).map(Number);
function luminance(c){return colors(c).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0)}
function contrast(a,b){const l=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (l[0]+.05)/(l[1]+.05)}
try {
 for(const width of [320,390,430,1440]) for(const locale of ["uz","ru"]) for(const theme of ["light","dark"]) {
  const context=await browser.newContext({viewport:{width,height:width<768?844:900},reducedMotion:"reduce",serviceWorkers:"block"});
  await context.addInitScript((theme)=>{localStorage.setItem("mazetto.customer.theme",theme);localStorage.setItem("mazetto.customer.splash.seen","1")},theme);
  await context.route("**/*",r=>{
   const req=r.request();if(!["GET","HEAD","OPTIONS"].includes(req.method()))return r.abort();
   const u=new URL(req.url());if(u.origin!==origin&&u.hostname!=="media.mazettofood.uz")return r.abort();return r.continue();
  });
  const page=await context.newPage(); await page.goto(origin+(locale==="ru"?"/ru":"/"));
  const search=page.locator(".mf-studio-search input");
  const searchGeom=await search.evaluate(el=>{const c=document.createElement("canvas").getContext("2d"),cs=getComputedStyle(el);c.font=cs.font;return {width:el.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight),text:c.measureText(el.placeholder).width};});
  assert.ok(searchGeom.text<=searchGeom.width+1,"Search placeholder must not truncate");
  assert.equal(await page.locator(".mf-studio-search .mz-motion-search__icon").count(),0,"No duplicated search icon");
  const cards=page.locator("[data-category-grid] [data-category-id]");
  await cards.first().waitFor();
  const ids=await cards.evaluateAll(els=>els.map(e=>e.getAttribute("data-category-id")));
  assert.equal(ids.length,9,"Real snapshot category count"); assert.equal(new Set(ids).size,ids.length);
  assert.equal(await page.locator(".mf-studio-category-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length),width<768?3:9);
  const results=[];const pics=[];
  for(const card of await cards.all()){
   await card.scrollIntoViewIfNeeded(); const pic=card.locator(".mf-studio-category-image img");
   await pic.waitFor(); await pic.evaluate(el=>el.decode());
   const d=await card.evaluate(el=>{
    const p=el.querySelector("img"),r=el.getBoundingClientRect(),l=el.querySelector(".mf-studio-category-name").getBoundingClientRect(),a=el.querySelector(".mf-studio-category-image").getBoundingClientRect();
    const s=getComputedStyle(el),t=getComputedStyle(el.querySelector(".mf-studio-category-name"));
    return {href:el.getAttribute("href"),src:p.getAttribute("src"),x:r.x,right:r.right,height:r.height,w:r.width,fit:getComputedStyle(p).objectFit,art:[a.width,a.height],imageBottom:p.getBoundingClientRect().bottom,imageTop:p.getBoundingClientRect().top,labelTop:l.top,artBottom:a.bottom,labelFits:l.bottom<=r.bottom+1&&l.left>=r.left-1&&l.right<=r.right+1,ink:t.color,background:s.backgroundColor};
   });
   assert.ok(d.x>=-1&&d.right<=width+1&&d.labelFits&&d.height>=44&&d.w>=44&&d.fit==="contain");
   assert.ok(d.imageBottom<=d.labelTop+1&&d.imageBottom<=d.artBottom+1,"image and label must not overlap");
   assert.match(d.src,/^\/studio-art\/.*\.webp$/); assert.match(d.href,/menu\?category=/); assert.ok(contrast(d.ink,d.background)>=4.5,"category contrast");
   results.push(d);pics.push(d.src)
  }
  assert.equal(new Set(pics).size,ids.length); assert.ok(Math.max(...results.map(r=>r.height))-Math.min(...results.map(r=>r.height))<=1);
  const hero=page.locator(".mf-studio-hero");await hero.locator("img").evaluate(el=>el.decode());
  const heroData=await hero.evaluate(el=>{const a=el.querySelector("a"),h=el.querySelector("h1"),r=el.getBoundingClientRect(),ar=a.getBoundingClientRect(),hr=h.getBoundingClientRect(),pic=el.querySelector("img");return {height:r.height,cta:ar.height,contained:ar.right<=r.right&&ar.bottom<=r.bottom&&hr.right<=r.right&&hr.top>=r.top,src:pic.currentSrc,animation:getComputedStyle(pic).animationName,ink:getComputedStyle(h).color,bg:getComputedStyle(el).backgroundColor,buttonInk:getComputedStyle(a).color,buttonBg:getComputedStyle(a).backgroundColor}});
  assert.ok(heroData.contained&&heroData.cta>=44&&heroData.animation==="none");
  assert.ok(heroData.src.includes(width<480?"hero-compact.webp":width<768?"hero-small.webp":"hero-wide.webp"));
  assert.ok(contrast(heroData.ink,heroData.bg)>=4.5&&contrast(heroData.buttonInk,heroData.buttonBg)>=4.5);
  const campaign=page.locator(".mf-studio-intro [data-home-campaign]"); await campaign.waitFor();
  const campaignCards=campaign.locator(".mf-studio-campaign-card");
  assert.equal(await campaignCards.count(),2);
  const all=campaign.locator(".mf-studio-campaign-all"); assert.match(await all.innerText(),locale==="ru"?/Все \(5\)/:/Barchasi \(5\)/);
  assert.ok(await all.isVisible()); assert.equal(await all.getAttribute("aria-expanded"),"false");
  const first=campaignCards.first(),photo=first.locator(".mf-studio-campaign-art img");
  await photo.evaluate(el=>el.decode());assert.equal(await photo.evaluate(el=>getComputedStyle(el).objectFit),"cover");
  await all.click();assert.equal(await campaignCards.count(),5);assert.equal(await all.getAttribute("aria-expanded"),"true");
  for(const card of await campaignCards.all()){await card.scrollIntoViewIfNeeded();await card.locator("img").evaluate(el=>el.decode());}
  const last=campaignCards.last(); await last.click(); const dlg=page.locator(".mf-story-dialog[open]"); await dlg.waitFor();
  await dlg.locator("img").evaluate(el=>el.decode()); assert.equal(await dlg.locator("img").evaluate(el=>getComputedStyle(el).objectFit),"contain");await page.keyboard.press("Escape");await dlg.waitFor({state:"detached"});
  await all.click();assert.equal(await campaignCards.count(),2);
  assert.ok(await campaign.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.evaluate(()=>window.scrollTo(0,0));await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(400);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  const y=(await page.locator("[data-product-card]").first().boundingBox()).y;
  await page.locator("nextjs-portal").evaluateAll(els=>els.forEach(el=>el.remove()));
  if(process.env.QA_OUT) await page.screenshot({path:process.env.QA_OUT+"/studio-"+locale+"-"+theme+"-"+width+".png",animations:"disabled"});
  console.log("PASS",width,locale,theme,"categories",ids.length,"campaigns",5,"first-product-y",Math.round(y),"hero",Math.round(heroData.height),"reduced-motion");
  await context.close();
 }
}finally{await browser.close()}
