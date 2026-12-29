/* global localStorage, sessionStorage, document, DataTransfer, ClipboardEvent, getComputedStyle, innerWidth */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.env.CUSTOMER_WEB_QA_URL??"http://127.0.0.1:39885").origin;
assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const browser=await chromium.launch();
try{
 for(const [width,motion] of [[320,"reduce"],[390,"no-preference"],[1440,"no-preference"]]){
  const page=await browser.newPage({viewport:{width,height:844},reducedMotion:motion,serviceWorkers:"block",hasTouch:width<768});
  const errors=[];page.on("pageerror",e=>errors.push(e.message));const requests=[];let verifies=0;
  await page.addInitScript(()=>localStorage.setItem("mazetto.customer.splash.seen","1"));
  await page.route("**/*",async r=>{
   const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
   if(u.pathname==="/api/v1/customer/auth/refresh")return r.fulfill({status:401,json:{success:false}});
   if(u.pathname==="/api/v1/customer/auth/request-code"){
    requests.push(r.request().postDataJSON());return r.fulfill({json:{success:true,data:{challenge:{phone:"+998901234567",expiresAt:new Date(Date.now()+60000).toISOString()},delivery:{status:"SENT",message:"Fixture code sent"}}}});
   }
   if(u.pathname==="/api/v1/customer/auth/verify-code"){
    verifies++;assert.equal(r.request().postDataJSON().code.length,6);
    await new Promise(resolve=>setTimeout(resolve,250));
    if(verifies===1)return r.fulfill({status:503,json:{success:false,error:{message:"Fixture unavailable"}}});
    if(verifies===2)return r.fulfill({status:401,json:{success:false,error:{message:"Invalid or expired verification code"}}});
    return r.fulfill({json:{success:true,data:{customer:{id:"fixture-otp",name:"Fixture",phone:"+998901234567"},tokens:{accessToken:"fixture-only",tokenType:"Bearer"}}}});
   }
   if(u.pathname==="/api/v1/customer/me/dashboard")return r.fulfill({json:{success:true,data:{id:"fixture-otp",name:"Fixture",phone:"+998901234567",favoriteIds:[],favorites:[],customerOrders:[]}}});
   if(u.pathname==="/api/v1/customer/me/favorites")return r.fulfill({json:{success:true,data:{productIds:[]}}});
   if(r.request().method()!=="GET")return r.abort();
   if(u.pathname.startsWith("/api/v1/"))return r.fulfill({json:{success:true,data:[]}});
   return r.continue();
  });
  await page.goto(origin+"/ru/profile?auth=1#form");
  const phone=page.locator("input[type=tel]").first();
  await phone.fill("901234567");
  const form=page.locator("form").filter({has:phone});
  await form.locator("[type=submit]").click();
  const code=form.locator('[autocomplete="one-time-code"]');
  await code.waitFor();
  assert.equal(await code.evaluate(el=>el===document.activeElement),true);
  assert.equal(await form.locator(".mz-code-cell").count(),6);
  assert.equal(await form.locator(".mz-code-cells").getAttribute("aria-hidden"),"true");
  await code.pressSequentially("123");
  await code.press("Backspace");assert.equal(await code.inputValue(),"12");
  assert.equal(await form.locator('[data-code-active="true"]').count(),1);
  assert.equal(await form.locator("[type=submit]").isDisabled(),true);
  await code.evaluate(el=>{const d=new DataTransfer();d.setData("text/plain","12 34-56");el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:d,bubbles:true,cancelable:true}));});
  assert.equal(await code.inputValue(),"123456");assert.equal(verifies,0);
  const motionName=await form.locator(".mz-code-digit").first().evaluate(el=>getComputedStyle(el).animationName);
  assert.equal(motionName==="none",motion==="reduce");
  await code.evaluate(el=>{el.setSelectionRange(2,4);el.dispatchEvent(new Event("select",{bubbles:true}));});
  await code.pressSequentially("78");assert.equal(await code.inputValue(),"127856");
  await form.evaluate(el=>{el.requestSubmit();el.requestSubmit();});
  await page.waitForFunction(()=>!document.querySelector('[autocomplete="one-time-code"]')?.disabled);
  assert.equal(verifies,1);assert.notEqual(await code.getAttribute("aria-invalid"),"true");
  await form.locator("[type=submit]").click();
  await page.waitForFunction(()=>document.querySelector('[autocomplete="one-time-code"]')?.getAttribute("aria-invalid")==="true");
  assert.equal(verifies,2);assert.equal(await form.locator("[data-code-invalid]").count(),1);
  await code.fill("987654");assert.notEqual(await code.getAttribute("aria-invalid"),"true");
  await form.locator("[type=submit]").click();
  await code.waitFor({state:"detached"});
  assert.equal(verifies,3);
  assert.deepEqual(requests,[{phone:"+998901234567"}]);
  assert.ok(await page.evaluate(()=>![...Object.values(localStorage),...Object.values(sessionStorage)].some(value=>value.includes("127856")||value.includes("987654"))));
  assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  console.log(JSON.stringify({width,motion,cells:6,paste:true,selection:true,networkRetry:true,invalidFeedback:true,noAutoSubmit:true,noDuplicate:true,fixtureOnly:true}));
  await page.close();
 }
 // Expiry must not cause a new request or verification, including synthetic form submits.
 const page=await browser.newPage({viewport:{width:390,height:780},serviceWorkers:"block"});
 let sends=0,verifies=0;
 await page.addInitScript(()=>localStorage.setItem("mazetto.customer.splash.seen","1"));
 await page.route("**/*",r=>{
  const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();
  if(u.pathname.endsWith("/auth/refresh"))return r.fulfill({status:401,json:{success:false}});
  if(u.pathname.endsWith("/auth/request-code")){sends++;return r.fulfill({json:{success:true,data:{challenge:{expiresAt:new Date(Date.now()+1600).toISOString()},delivery:{status:"SENT",message:"Fixture"}}}});}
  if(u.pathname.endsWith("/auth/verify-code")){verifies++;return r.abort();}
  if(u.pathname.startsWith("/api/v1/"))return r.fulfill({json:{success:true,data:[]}});
  return r.continue();
 });
 await page.goto(origin+"/ru/profile?auth=1#form");
 const phone=page.locator("input[type=tel]").first();await phone.fill("901234567");
 const form=page.locator("form").filter({has:phone});await form.locator("[type=submit]").click();
 const code=form.locator('[autocomplete="one-time-code"]');await code.waitFor();
 await code.fill("123456");
 await page.waitForFunction(()=>document.querySelector('[autocomplete="one-time-code"]')?.getAttribute("aria-invalid")==="true");
 assert.equal(await form.locator("[type=submit]").isDisabled(),true);
 await form.evaluate(el=>el.requestSubmit());assert.equal(verifies,0);assert.equal(sends,1);
 assert.equal(await form.getByRole("button",{name:/Отправить код повторно/}).isDisabled(),true);
 console.log("EXPIRY_AND_COOLDOWN_PASS");await page.close();
}finally{await browser.close()}
