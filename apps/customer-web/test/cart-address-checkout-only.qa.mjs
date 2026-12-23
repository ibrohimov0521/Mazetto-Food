/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.argv[2]??"http://localhost:43763").origin;
assert.match(origin,/^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const browser=await chromium.launch();
const customer={id:"cart-address-test",name:"Fixture",phone:"+998900000000"};
const branch={id:"branch",name:"Fixture Branch",address:"Fixture Branch Address",pickupEnabled:true,deliveryEnabled:true};
const location={source:"map",latitude:41.22,longitude:69.21,address:"Fixture Street",house:"42",apartment:"8",entrance:"",floor:"",landmark:""};
try{
 for(const [width,locale,mode] of [[320,"uz","none"],[390,"uz","saved"],[390,"ru","saved"],[430,"ru","none"],[1440,"uz","pickup"],[390,"uz","error"],[390,"ru","guest"]]){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<768,hasTouch:width<768,colorScheme:locale==="ru"?"dark":"light",serviceWorkers:"block",reducedMotion:"reduce"});
  const ru=locale==="ru",prefix=ru?"/ru":"";
  await ctx.addInitScript(({customer,branch,location,mode})=>{
   localStorage.setItem("mazetto.customer.splash.seen","1");
   localStorage.setItem("mazetto.customer.cart",JSON.stringify([{key:"fixture-product",productId:"fixture-product",productName:"Fixture Lavash",unitPrice:"38000",quantity:2,modifiers:[]}]));
   if(mode!=="none"&&mode!=="guest")for(const owner of ["guest",customer.id])localStorage.setItem("mazetto.customer.fulfillment."+owner,JSON.stringify({confirmed:true,selection:{type:mode==="pickup"?"PICKUP":"DELIVERY",branchId:branch.id,branchName:branch.name,branchAddress:branch.address,...(mode==="pickup"?{}:{location})}}));
  },{customer,branch,location,mode});
  let quotes=0;let submitted=0;
  await ctx.route("**/*",async r=>{
   const req=r.request(),u=new URL(req.url()),p=u.pathname;
   if(u.origin!==origin)return r.abort();
   if(!p.startsWith("/api/"))return r.continue();
   const json=data=>r.fulfill({json:{success:true,data}});
   if(p.endsWith("/customer/auth/refresh"))return mode==="guest"?r.fulfill({status:401,json:{success:false}}):json({customer,tokens:{accessToken:"fixture-only",tokenType:"Bearer"}});
   if(p.endsWith("/customer/branches"))return json([branch]);
   if(p.endsWith("/customer/menu/products"))return json([]);
   if(p.endsWith("/customer/checkout/quote")){
    quotes++;
    if(mode==="error")return r.fulfill({status:400,json:{success:false,message:"Fixture quote unavailable"}});
    return json({subtotal:"76000",deliveryFee:mode==="pickup"?"0":"6500",total:mode==="pickup"?"76000":"82500",paymentMethods:[{code:"CASH",label:"Naqd",status:"AVAILABLE"}]});
   }
   if(req.method()!=="GET"){submitted++;return r.abort()}
   return json([]);
  });
  try{
   const page=await ctx.newPage();
   await page.goto(origin+prefix+"/cart",{waitUntil:"domcontentloaded"});
   await page.getByText("Fixture Lavash",{exact:true}).waitFor();
   const dock=page.locator(".mf-order-action[data-placement=cart]");
   const link=dock.getByRole("link",{name:ru?"К оплате":"To‘lovga",exact:true});
   if(mode==="saved"||mode==="pickup")await dock.getByText(mode==="pickup"?/76[\s\u202f]*000/:/82[\s\u202f]*500/).waitFor();
   if(mode==="error")await page.getByRole("button",{name:"Qayta urinish",exact:true}).waitFor();
   await link.waitFor();
   assert.equal(await page.locator(".mf-cart-destination").count(),0);
   assert.equal(await page.getByText(/Fixture Street|Fixture Branch Address/).count(),0);
   assert.equal(await page.locator("dialog[open]").count(),0);
   if(mode==="saved"||mode==="pickup"||mode==="none")assert.equal(await page.locator(".mf-cart-summary").count(),0);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
   if(process.env.QA_OUT)await page.screenshot({path:process.env.QA_OUT+"/cart-"+width+"-"+locale+"-"+mode+".png"});
   await link.click();
   await page.waitForURL(/\/checkout(?:\?.*)?$/);
   if(mode==="guest")await page.getByText(ru?"Подтвердите телефон":"Telefonni tasdiqlang",{exact:false}).first().waitFor();
   else{
    await page.locator("#delivery-address").waitFor();
    if(mode==="saved"||mode==="error")await page.locator("#delivery-address").getByText(/Fixture Street/).waitFor();
    if(mode==="pickup")await page.locator("#delivery-address").getByText(branch.name,{exact:true}).waitFor();
    if(mode==="none")await page.locator("#delivery-address").getByRole("button").first().waitFor();
   }
   assert.equal(submitted,0);
   console.log("PASS",width,locale,mode,"no cart address; checkout reachable; quote calls",quotes);
  }finally{await ctx.close()}
 }
}finally{await browser.close()}
