/* global getComputedStyle, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:3979").origin;
assert.match(origin,/^http:\/\/localhost:\d+$/);
const category={id:"drinks",code:"DRINKS",name:"Ichimliklar",miniCategories:[]};
const products=[
  {id:"fixture-classic",name:"Классический яблочный напиток 500 мл",description:"Добавлен яблочный сок. Полный состав в описании товара.",
    sellingPrice:"1200000",variants:[{id:"large",name:"500 мл",isDefault:true,sellingPrice:"1200000"},{id:"small",name:"250 мл",sellingPrice:"7000"}]},
  {id:"fixture-short",name:"Sinov suv 250 ml",description:null,sellingPrice:"7000",variants:[]},
].map(product=>({...product,categoryId:category.id,category,modifiers:[],imageUrl:"/menu-media/source/products/chizburger.webp"}));
const browser=await chromium.launch();
try {
  for(const locale of ["uz","ru"]) {
    const page=await browser.newPage({viewport:{width:320,height:650},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    await page.route("**/*",route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin) return route.abort();
      if(!u.pathname.startsWith("/api/v1/")) return route.continue();
      const data=u.pathname.endsWith("/customer/menu/categories")?[category]:u.pathname.endsWith("/customer/menu/products")?products:[];
      return route.fulfill({json:{success:true,data}});
    });
    await page.goto(origin+(locale==="ru"?"/ru/menu":"/menu"));
    const cards=page.locator("[data-product-card]");
    await cards.first().waitFor({timeout:18000});
    assert.equal(await cards.count(),2);
    const media=cards.first().locator("img");
    assert.equal(await media.evaluate(element=>getComputedStyle(element).objectFit),"contain");
    const a=await cards.first().locator("[data-compact-control]").boundingBox();
    const b=await cards.nth(1).locator("[data-compact-control]").boundingBox();
    assert.ok(a.height>=44&&b.height>=44&&Math.abs(a.y-b.y)<=1,JSON.stringify({a,b}));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR)await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/menu-product-"+locale+".png"});
    await page.close();
    console.log(locale,"320px: full drink media, aligned actions, large price and no horizontal overflow");
  }
} finally {await browser.close();}
