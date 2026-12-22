/* global document, localStorage */
import assert from "node:assert/strict";
const {chromium}=await import(process.env.MAZETTO_QA_PLAYWRIGHT_MODULE??"playwright");
const origin=new URL(process.argv[2]??"http://localhost:43742").origin;
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser=await chromium.launch();
try{
for(const width of [320,390,1440])for(const locale of ["uz","ru"]){
 const ru=locale==="ru",prefix=ru?"/ru":"";
 const page=await browser.newPage({viewport:{width,height:780},reducedMotion:"reduce",serviceWorkers:"block"});
 const session={id:"customer-fixture",name:"Sinov",phone:"+998900000000",accessToken:"fixture-only",refreshToken:"fixture-only",tokenType:"Bearer"};
 const destination={latitude:41.3123,longitude:69.28,source:"map",address:"Sinov ko‘chasi",house:"42",apartment:"",entrance:"",floor:"",landmark:""};
 const restaurant={latitude:41.31,longitude:69.278};
 let phase="NEW",edits=0;
 const order=()=>({id:"fixture-order",type:"DELIVERY",status:phase,deliveryLocation:destination,deliveryAddress:"Sinov ko‘chasi 42",createdAt:new Date().toISOString(),paymentMethod:"CASH",branch:{name:"Sinov filial"},order:{id:"fixture-internal",status:phase,orderNumber:"WEB-42",total:"44500",subtotal:"38000",deliveryFeeTotal:"6500",items:[],payments:[],statusHistory:[]}});
 await page.addInitScript(s=>{localStorage.setItem("mazetto.customer.session",JSON.stringify(s));localStorage.setItem("mazetto.customer.splash.seen","1")},session);
 await page.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.hostname.includes("tile.")||url.hostname.includes("basemaps"))return route.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=","base64")});
  if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith("/api/"))return route.continue();
  const json=data=>route.fulfill({json:{success:true,data}});
  if(url.pathname.endsWith("/auth/refresh"))return json({customer:session,tokens:session});
  if(url.pathname.endsWith("/orders/active"))return json(phase==="COMPLETED"?[]:[order()]);
  if(url.pathname.endsWith("/orders/fixture-order"))return json(order());
  if(url.pathname.endsWith("/orders/fixture-order/tracking"))return json(phase==="SERVED"?{status:"active",restaurant,destination,courierPhone:"+998900000000",location:{latitude:41.311,longitude:69.279,updatedAt:new Date().toISOString()}}:{status:"waiting",restaurant,destination,location:null});
  if(url.pathname.endsWith("/orders/fixture-order/address")){assert.equal(route.request().method(),"PATCH");edits++;return json({deliveryLocation:destination});}
  if(route.request().method()!=="GET")return route.abort();
  return json([]);
 });
 // Menu has an authenticated active strip, not an Orders tab.
 await page.goto(origin+prefix+"/menu");
 const card=page.locator(".mf-active-order-card");await card.waitFor();
 assert.match(await card.innerText(),/WEB-42/);
 assert.equal(await page.locator(".mf-bottom-nav a[href$='/orders']").count(),0);
 assert.equal(await page.locator(".mf-account-menu").count(),1);
 await card.click();
 await page.locator("dialog[open]").waitFor();
 await page.locator(".mz-tracking-restaurant").waitFor();
 await page.locator(".mz-tracking-destination").waitFor();
 assert.equal(await page.locator(".mz-tracking-courier").count(),0);
 if(process.env.QA_OUT)await page.screenshot({path:process.env.QA_OUT+"/web-tracking-new-"+width+"-"+locale+".png"});
 // Editing the customer's own address persists through the fixture endpoint.
 await page.getByRole("button",{name:ru?"Детали адреса":"Manzil tafsilotlari",exact:true}).click();
 await page.locator(".mf-edit-order-address[open]").waitFor();
 assert.match(await page.locator(".mf-edit-order-address [data-over-limit]").innerText(),/0 \/ 100/);
 await page.getByRole("button",{name:ru?"Сохранить адрес":"Manzilni saqlash",exact:true}).click();
 await page.locator(".mf-edit-order-address").waitFor({state:"detached"});
 assert.equal(edits,1);
 // Only fresh assigned location renders a courier pin; then completed removes the active menu card.
 phase="SERVED";
 await page.reload();
 await page.locator(".mz-tracking-courier").waitFor();
 assert.equal(await page.getByRole("link",{name:ru?"Связаться с курьером":"Kuryer bilan aloqa"}).getAttribute("href"),"tel:+998900000000");
 if(process.env.QA_OUT)await page.screenshot({path:process.env.QA_OUT+"/web-tracking-served-"+width+"-"+locale+".png"});
 phase="COMPLETED";
 await page.goto(origin+prefix+"/menu");
 await page.waitForTimeout(700);
 assert.equal(await page.locator(".mf-active-order-card").count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
 console.log("PASS Web",width,locale,"restaurant+destination+assigned courier, address save, completed removal");
 await page.close();
}
}finally{await browser.close();}
