/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";

const origin = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3941").origin;
assert.match(origin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const apiOrigin = new URL(process.env.POS_WEB_QA_API_URL ?? origin).origin;
assert.match(apiOrigin, /^http:\/\/(?:localhost|127\.0\.0\.1):\d+$/);
const cors = {"access-control-allow-origin":origin,"access-control-allow-credentials":"true","access-control-allow-headers":"Authorization, Content-Type, X-Mazetto-Device-Id",
  "access-control-allow-methods":"GET,PATCH,POST,OPTIONS"};
const drink = { id:"qa-pepsi", code:"PEPSI", name:"Pepsi", categoryId:"cat",
  variants:[{id:"025",code:"025",name:"0.25 L",isDefault:true,isAvailable:true},{id:"050",code:"050",name:"0.5 L",isAvailable:true}] };
const base = { id:"qa-set", code:"QA-SET", name:"QA Set", description:"Sinov seti", categoryId:"cat",
  preparationTime:10, sellingPrice:"32000", isAvailable:true, isRecommended:false,
  isCombo:true, sortOrder:1, catalogVisibility:"CANONICAL", printerRouting:"KITCHEN",
  variants:[{id:"set-price",name:"Asosiy",sellingPrice:"32000",isDefault:true}],
  bundleItems:[{id:"item",componentCode:"PEPSI",componentName:"Pepsi",componentProduct:drink,quantity:"1",unitLabel:"dona"}] };
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH || undefined});
try {
  for (const width of [390,1440]) {
    const ctx=await browser.newContext({viewport:{width,height:850},hasTouch:width<600,isMobile:width<600});
    await ctx.addInitScript(() => localStorage.setItem("mazetto.auth.session",JSON.stringify({
      user:{id:"qa",isGlobalScope:true,roles:["SUPER_ADMIN"],permissions:["*"]},
      tokens:{accessToken:"fixture",tokenType:"Bearer"},
    })));
    let product=base;
    const writes=[];
    await ctx.route("**/*",route => {
      const request=route.request(), url=new URL(request.url());
      if (!url.pathname.startsWith("/api/v1/")) return url.origin === origin ? route.continue() : route.abort();
      if (url.origin !== apiOrigin) return route.abort();
      if (request.method() === "OPTIONS") return route.fulfill({status:204,headers:cors});
      if (url.pathname.endsWith("/devices/heartbeat") && request.method() === "POST") {
        return route.fulfill({headers:cors,json:{success:true,data:{}}});
      }
      let data=[];
      if(url.pathname.endsWith("/menu/products/qa-set")){
        if(request.method()==="PATCH"){
          const body=request.postDataJSON();
          writes.push(body);
          product={...product,bundleItems:body.bundleItems.map(row=>({...row,componentProduct:drink}))};
        }
        data=product;
      } else if(request.method()!=="GET") return route.abort();
      else if(url.pathname.endsWith("/menu/products")) data=[base,drink];
      else if(url.pathname.endsWith("/menu/categories")) data=[{id:"cat",name:"Setlar",miniCategories:[]}];
      return route.fulfill({headers:cors,json:{success:true,data}});
    });
    const page=await ctx.newPage();
    await page.goto(origin+"/admin/products/qa-set");
    const select=page.getByRole("combobox",{name:"Aniq variant"});
    const compareWarning=page.getByText(/Hozircha bu set/);
    const save=page.getByRole("button",{name:"Saqlash",exact:true});
    await compareWarning.waitFor();
    assert.match(await select.innerText(),/Tanlanmagan/);
    await select.click();
    await page.getByRole("option",{name:"0.25 L",exact:true}).click();
    await save.waitFor();
    await compareWarning.waitFor({state:"hidden"});
    await select.click();
    await page.getByRole("option",{name:"0.5 L",exact:true}).click();
    await save.click();
    await save.waitFor({state:"hidden"});
    assert.equal(writes.length,1);
    assert.equal(writes[0].bundleItems[0].componentProductId,"qa-pepsi");
    assert.equal(writes[0].bundleItems[0].componentVariantId,"050");
    await page.reload();
    await select.waitFor();
    assert.match(await select.innerText(),/0\.5 L/);
    assert.equal(writes.length,1);
    console.log(width+": verified incomplete warning, both sizes, exactly one saved variant and reload");
    await ctx.close();
  }
} finally { await browser.close(); }
