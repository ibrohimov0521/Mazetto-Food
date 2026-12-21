/* global getComputedStyle, document, window */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { category, products } from "./menu-product-media-fixture.mjs";
const origin=new URL(process.argv[2]??"http://localhost:3979").origin;
assert.match(origin,/^http:\/\/localhost:\d+$/);
const browser=await chromium.launch();
try {
  for(const [locale,width,initialQuantity] of [["uz",320,0],["ru",320,0],["ru",390,9],["uz",430,99],["ru",768,0],["uz",1200,0],["ru",1440,0]]) {
    const page=await browser.newPage({viewport:{width,height:760},isMobile:width<768,hasTouch:width<768,reducedMotion:width===320?"reduce":"no-preference",serviceWorkers:"block"});
    if(initialQuantity){
      await page.addInitScript(quantity=>{
        window.localStorage.setItem("mazetto.customer.cart", JSON.stringify([{
          key:"fixture-short-base--", productId:"fixture-short", productName:"Sinov suv 250 ml",
          unitPrice:"7000", quantity, modifiers:[],
        }]));
      }, initialQuantity);
    }
    await page.route("**/*",route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin) return route.abort();
      if(!u.pathname.startsWith("/api/v1/")) return route.continue();
      const data=u.pathname.endsWith("/customer/menu/categories")?[category]:u.pathname.endsWith("/customer/menu/products")?products:[];
      return route.fulfill({json:{success:true,data}});
    });
    await page.goto(origin+(locale==="ru"?"/ru/menu":"/menu"));
    const cards=page.locator("[id^=menu-product-fixture-]");
    await cards.first().waitFor({timeout:18000});
    assert.equal(await cards.count(),2);
    await page.evaluate(()=>document.fonts.ready);
    const heights=await cards.evaluateAll(nodes=>nodes.map((node)=>{
      const card=node.getBoundingClientRect();
      const price=node.querySelector(".mf-product-price").getBoundingClientRect();
      return {top:card.top,bottom:card.bottom,priceBottom:price.bottom};
    }));
    if(Math.abs(heights[0].top-heights[1].top)<=1){
      if(process.env.MAZETTO_GEOMETRY_BASELINE!=="1"){
        assert.ok(Math.abs(heights[0].bottom-heights[1].bottom)<=1, JSON.stringify(heights));
        assert.ok(Math.abs(heights[0].priceBottom-heights[1].priceBottom)<=1, JSON.stringify(heights));
      }
      console.log(locale,width,"paired card and price geometry",JSON.stringify(heights));
    }
    const media=cards.first().locator("img");
    assert.equal(await media.evaluate(element=>getComputedStyle(element).objectFit),"contain");
    const a=await cards.first().locator("[data-compact-control=add]").boundingBox();
    const b=await cards.nth(1).locator("[data-compact-control=add]").boundingBox();
    assert.ok(a.height>=44&&b.height>=44&&Math.abs(a.y-b.y)<=1,JSON.stringify({a,b}));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
    if(process.env.MAZETTO_GEOMETRY_BASELINE!=="1"){
      const [minus,plus]=await cards.nth(1).locator("[data-compact-control]").all();
      await page.waitForFunction(({count,id})=>document.querySelector(id)?.textContent===String(count),{count:initialQuantity,id:"#menu-product-fixture-short output"});
      assert.ok(await cards.first().locator('[data-compact-control="add"]').isDisabled(),"Mandatory size must not be added without choice");
      assert.equal(await plus.isDisabled(),initialQuantity===99);
      assert.equal(await minus.isDisabled(),initialQuantity===0);
      if(initialQuantity<99){
        await plus.click();
        await page.waitForFunction(count=>document.querySelector("#menu-product-fixture-short output")?.textContent===String(count),initialQuantity+1);
        if(initialQuantity===0&&locale==="ru"){
          await page.getByRole("status").filter({hasText:/В корзине:/}).waitFor();
          assert.equal(await page.getByText(/savatga qo.shi/).count(),0,"No Uzbek cart feedback on RU");
        }
      } else {
        await minus.click();
        await page.waitForFunction(()=>document.querySelector("#menu-product-fixture-short output")?.textContent==="98");
      }
    }
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR)await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/menu-product-"+locale+"-"+width+".png"});
    await page.close();
    console.log(locale,width,"px: full drink media, aligned actions, large price and no horizontal overflow");
  }
} finally {await browser.close();}
