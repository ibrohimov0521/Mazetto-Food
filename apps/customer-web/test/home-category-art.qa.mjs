/* global document,window */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:43748").origin;
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser=await chromium.launch();
try {
 for(const width of [320,390,430,1440]) for(const locale of ["uz","ru"]) {
  const context=await browser.newContext({viewport:{width,height:width<768?844:900},reducedMotion:"reduce",serviceWorkers:"block"});
  await context.addInitScript((theme)=>window.localStorage.setItem("mazetto.customer.theme",theme),locale==="ru"?"dark":"light");
  await context.route("**/*",r=>{
   const req=r.request();
   if(!["GET","HEAD","OPTIONS"].includes(req.method()))return r.abort();
   const u=new URL(req.url());
   if(u.origin!==origin&&u.hostname!=="media.mazettofood.uz")return r.abort();
   return r.continue();
  });
  const page=await context.newPage();
  await page.goto(origin+(locale==="ru"?"/ru":"/"));
  const track=page.locator(".mf-category-loop-group").first();
  const cards=track.locator(".mf-home-category-card");
  await cards.first().waitFor();
  await track.scrollIntoViewIfNeeded();
  assert.ok(await cards.count()>=8);
  await page.waitForFunction(()=>Array.from(document.querySelectorAll(".mf-category-loop-group:first-child .mf-home-category-art img")).every(el=>el.complete&&el.naturalWidth>0),null,{timeout:20000});
  const results=[];
  for(const card of await cards.all()){
   await card.scrollIntoViewIfNeeded();
   const pic=card.locator(".mf-home-category-art img");
   await pic.waitFor();
   assert.ok(await pic.evaluate(el=>el.complete&&el.naturalWidth>0));
   const vals=await card.evaluate(el=>{
    const pic=el.querySelector("img"),art=el.querySelector(".mf-home-category-art"),label=el.querySelector(".mf-home-category-label");
    const p=pic.getBoundingClientRect(),r=art.getBoundingClientRect(),c=el.getBoundingClientRect(),l=label.getBoundingClientRect();
    return {art:pic.getAttribute("src"),radius:window.getComputedStyle(pic).borderRadius,fit:window.getComputedStyle(pic).objectFit,
     imageWidth:p.width,imageHeight:p.height,artWidth:r.width,artHeight:r.height,cardHeight:c.height,labelFits:l.bottom<=c.bottom+1&&l.left>=c.left-1&&l.right<=c.right+1};
   });
   assert.ok(vals.art?.startsWith("/category-art/")&&vals.art.endsWith(".svg"));
   assert.equal(vals.fit,"contain");assert.equal(vals.radius,"0px");assert.ok(vals.labelFits);
   assert.ok(vals.imageWidth<=vals.artWidth+1&&vals.imageHeight<=vals.artHeight+1,"Artwork stays entirely inside its card");
   results.push(vals);
  }
  assert.equal(new Set(results.map(x=>x.art)).size,results.length,"Each category has independent artwork");
  assert.ok(Math.max(...results.map(x=>x.cardHeight))-Math.min(...results.map(x=>x.cardHeight))<=1,"Symmetric card heights");
  const campaign=page.locator(".mf-counter-campaign-card").first();
  await campaign.scrollIntoViewIfNeeded();
  const photo=campaign.locator(".mf-counter-campaign-art img");
  await photo.waitFor();
  await photo.evaluate(el=>el.decode());
  const photoGeometry=await photo.evaluate(el=>{const r=el.getBoundingClientRect(),p=el.closest(".mf-counter-campaign-art").getBoundingClientRect();return{fit:window.getComputedStyle(el).objectFit,w:r.width,h:r.height,pw:p.width,ph:p.height};});
  assert.equal(photoGeometry.fit,"cover");
  assert.ok(Math.abs(photoGeometry.w-photoGeometry.pw)<=1&&Math.abs(photoGeometry.h-photoGeometry.ph)<=1);
  if(await campaign.getAttribute("aria-haspopup")==="dialog"){
   await campaign.click();const viewer=page.locator(".mf-story-dialog[open]");await viewer.waitFor();
   assert.equal(await viewer.locator("img").evaluate(el=>window.getComputedStyle(el).objectFit),"contain");
   await viewer.locator("button").click();await viewer.waitFor({state:"detached"});
  }
  await page.evaluate(()=>{document.querySelector(".mf-category-loop").scrollLeft=0;document.querySelector(".mf-counter-campaign-track").scrollLeft=0;window.scrollTo(0,0);});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  if(process.env.QA_OUT)await page.screenshot({path:process.env.QA_OUT+"/home-category-art-"+locale+"-"+width+".png",animations:"disabled"});
  console.log("PASS",width,locale,"icons",results.length,"all images fill respective cell, labels fit");
  await context.close();
 }
}finally{await browser.close();}
