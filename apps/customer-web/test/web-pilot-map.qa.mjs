/* global navigator, window, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.env.CUSTOMER_WEB_QA_URL??"http://localhost:3994").origin;
assert.match(origin,/^http:\/\/localhost:\d+$/);
const actor={id:"qa-customer",name:"Sinov",phone:"+998900000000"};
const routePrefix="/customer/me/orders/qa-order";
const now=new Date().toISOString();
const order={
  id:"qa-order",status:"SERVED",type:"DELIVERY",createdAt:now,
  order:{id:"qa-internal",status:"SERVED",orderNumber:"QA-77",total:"44000",items:[
    {id:"line",productName:"Sinov mahsuloti",quantity:"1",unitPrice:"44000",totalPrice:"44000"},
  ],payments:[],statusHistory:[]},
};
const browser=await chromium.launch();
try {
  for(const [locale,width,theme] of [["uz",320,"light"],["ru",390,"light"],["uz",430,"dark"],["ru",320,"dark"]]) {
    const ctx=await browser.newContext({viewport:{width,height:740},hasTouch:true,isMobile:true,serviceWorkers:"block"});
    await ctx.addInitScript((scheme)=>{
      window.localStorage.setItem("mazetto.customer.theme", scheme);
      window.qaGeo=0;
      for(const method of ["getCurrentPosition","watchPosition"])Object.defineProperty(navigator.geolocation,method,{value:()=>{window.qaGeo++;}});
    }, theme);
    let stale=false;
    let writes=0;
    await ctx.route("**/*",async route=>{
      const req=route.request(), u=new URL(req.url());
      if(u.origin!==origin)return route.abort();
      if(!u.pathname.startsWith("/api/v1/"))return route.continue();
      const p=u.pathname.slice("/api/v1".length);
      if(req.method()!=="GET"&&p!=="/customer/auth/refresh"){writes++;return route.abort();}
      const destination={latitude:41.232,longitude:69.217};
      const data=p===routePrefix?order:p===routePrefix+"/tracking"?
        stale?{status:"stale",navigationPilot:true,location:null,lastFixAt:new Date(Date.now()-41000).toISOString(),destination}:
          {status:"active",navigationPilot:true,location:{latitude:41.2215,longitude:69.209,updatedAt:new Date().toISOString()},destination,
            route:{geometry:[[41.2215,69.209],[41.222,69.211],[41.232,69.217]],distanceMeters:1800,durationSeconds:220}}:
        p==="/customer/auth/refresh"?{customer:actor,tokens:{accessToken:"fixture",tokenType:"Bearer"}}:p==="/customer/profile"?actor:[];
      return route.fulfill({json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+(locale==="ru"?"/ru":"")+"/orders/qa-order");
    const panel=page.getByRole("dialog",{name:locale==="ru"?"Отследить курьера":"Kuryerni kuzatish"});
    await panel.waitFor();
    await panel.getByText(locale==="ru"?"Примерно 4 мин":"Taxminan 4 daqiqa",{exact:true}).waitFor();
    await panel.locator(".mz-tracking-courier").waitFor();
    assert.ok(await panel.locator(".mz-tracking-courier").evaluate(node=>node.style.getPropertyValue("--tracking-heading")!=="0deg"));
    const actions=await panel.locator('[class*="journeyActions"] > :is(button,a)').evaluateAll(nodes=>nodes.map(node=>{
      const css=window.getComputedStyle(node),icon=node.querySelector("svg").getBoundingClientRect();
      return {background:css.backgroundImage,shadow:css.boxShadow,iconWidth:icon.width,iconHeight:icon.height};
    }));
    assert.equal(actions.length,3);
    assert.ok(actions.every(a=>a.background==="none"&&a.shadow==="none"&&a.iconWidth===44&&a.iconHeight===44),"Web/Telegram buttons share the same flat icon appearance");
    const full=await panel.boundingBox();
    assert.ok(full.width>=width-1);
    const status=panel.getByRole("status").filter({hasText:locale==="ru"?"Примерно 4 мин":"Taxminan 4 daqiqa"});
    const readContrast=(element)=>element.evaluate((node)=>{
      const ctx=document.createElement("canvas").getContext("2d", {willReadFrequently:true});
      function paint(color){
        ctx.clearRect(0,0,1,1);
        ctx.fillStyle=color;
        ctx.fillRect(0,0,1,1);
        return ctx.getImageData(0,0,1,1).data;
      }
      function luminance(rgb){
        const [r,g,b]=[...rgb.slice(0,3)].map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
        return .2126*r+.7152*g+.0722*b;
      }
      const foreground=luminance(paint(window.getComputedStyle(node).color));
      for(let surface=node; surface; surface=surface.parentElement){
        const rgba=paint(window.getComputedStyle(surface).backgroundColor);
        if(rgba[3]!==255)continue;
        const background=luminance(rgba);
        return (Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05);
      }
      return 0;
    });
    const contrast=await readContrast(status);
    assert.ok(contrast>=4.5, `${locale} ${theme} tracking text contrast ${contrast.toFixed(2)}:1`);
    const retry=panel.getByRole("button",{name:locale==="ru"?"Проверить ещё раз":"Qayta tekshirish"});
    const retryBox=await retry.boundingBox();
    assert.ok(retryBox.width>=44 && retryBox.height>=44);
    const summary=panel.getByRole("button",{name:locale==="ru"?"Детали заказа":"Buyurtma tafsiloti",exact:false});
    assert.ok(await readContrast(summary)>=4.5, "Order details label should be readable");
    assert.ok(await readContrast(panel.getByText(locale==="ru"?"Отследить курьера":"Kuryerni kuzatish",{exact:true}))>=4.5, "Sheet title should be readable");
    const map=await panel.locator(".leaflet-container").boundingBox();
    assert.ok(map.height/full.height>=.64, "Map should occupy at least about 65% of the expanded view");
    if(process.env.MAZETTO_QA_SCREENSHOT_DIR)await page.screenshot({path:process.env.MAZETTO_QA_SCREENSHOT_DIR+"/web-customer-map-"+locale+"-"+theme+".png"});
    stale=true;
    await panel.getByRole("button",{name:locale==="ru"?"Проверить ещё раз":"Qayta tekshirish"}).click();
    await panel.locator(".mz-tracking-courier").waitFor({state:"detached"});
    await panel.locator(".mz-tracking-destination").waitFor();
    assert.equal(await panel.locator(".mz-tracking-road").count(),0);
    await summary.click();
    await page.locator("#customer-order-receipt").getByText(/Sinov mahsuloti/).waitFor();
    assert.equal(await page.evaluate(()=>window.qaGeo),0);
    assert.equal(writes,0);
    console.log(locale,width,theme,contrast.toFixed(2)+":1","full-screen tracking, validated route and details, stale drops route and no client GPS");
    await ctx.close();
  }
}finally{await browser.close();}
