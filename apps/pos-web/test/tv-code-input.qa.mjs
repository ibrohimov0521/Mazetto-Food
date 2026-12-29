/* global localStorage, document, DataTransfer, ClipboardEvent */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const base=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:39886");assert.match(base.hostname,/^(127\.0\.0\.1|localhost)$/);
const browser=await chromium.launch();
try{for(const width of [320,390,1440]){
 const page=await browser.newPage({viewport:{width,height:844},reducedMotion:width===320?"reduce":"no-preference",serviceWorkers:"block"});
 const user={id:"fixture-admin",roles:["SUPER_ADMIN"],permissions:["*"],isGlobalScope:true};let requests=0;let devices=[];const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(u=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user:u,tokens:{accessToken:"fixture",tokenType:"Bearer"}})),user);
 await page.route("**/*",async r=>{
  const u=new URL(r.request().url());if(u.origin!==base.origin)return r.abort();if(!u.pathname.startsWith("/api/v1/"))return r.continue();
  const method=r.request().method(),json=data=>r.fulfill({json:{success:true,data}});
  if(u.pathname.endsWith("/auth/me"))return json(user);
  if(u.pathname.endsWith("/branches"))return json([{id:"fixture-branch",code:"QA",name:"Sinov filial",isActive:true}]);
  if(u.pathname.endsWith("/tv-devices/admin")&&method==="GET")return json({devices});
  if(u.pathname.endsWith("/tv-devices/admin")&&method==="POST"){
    requests++;const data=r.request().postDataJSON();assert.equal(data.branchId,"fixture-branch");
    await new Promise(resolve=>setTimeout(resolve,200));
    if(requests===1){assert.equal(data.code,"012345");return r.fulfill({status:400,json:{success:false,error:{message:"Kod yaroqsiz yoki muddati tugagan."}}});}
    assert.equal(data.code,"098765");const row={id:"fixture-tv",branchId:"fixture-branch",branchName:"Sinov filial",name:data.name,displaySources:["WEB","POS"],displayTypes:["DINE_IN"],announceTypes:["DINE_IN"],soundEnabled:true,lastSeenAt:null};devices=[row];return json(row);
  }
  if(method!=="GET"&&!u.pathname.endsWith("/devices/heartbeat"))return r.abort();return json([]);
 });
 await page.goto(new URL("/admin/tv-devices",base).href);
 await page.getByRole("button",{name:"Televizor qo‘shish"}).click();
 const dialog=page.getByRole("dialog");await dialog.waitFor();
 await dialog.getByRole("combobox",{name:"Filial",exact:true}).click();await page.getByRole("option",{name:"Sinov filial",exact:true}).click();
 const code=dialog.getByLabel("6 xonali kod");
 assert.equal(await code.getAttribute("autocomplete"),"off");
 assert.equal(await dialog.locator(".mz-code-cell").count(),6);
 await code.pressSequentially("01234");assert.equal(await dialog.getByRole("button",{name:"Ulash"}).isDisabled(),true);
 await code.press("Backspace");await code.pressSequentially("45");assert.equal(await code.inputValue(),"012345");
 const form=dialog.locator("form");await form.evaluate(el=>{el.requestSubmit();el.requestSubmit();});
 await page.waitForFunction(()=>document.querySelector(".mz-code-native")?.getAttribute("aria-invalid")==="true");
 assert.equal(requests,1);
 await code.evaluate(el=>{const paste=new DataTransfer();paste.setData("text/plain","098-765");el.dispatchEvent(new ClipboardEvent("paste",{clipboardData:paste,bubbles:true,cancelable:true}));});
 assert.equal(await code.inputValue(),"098765");assert.notEqual(await code.getAttribute("aria-invalid"),"true");
 await dialog.getByRole("button",{name:"Ulash"}).click();
 await dialog.waitFor({state:"hidden"});await page.getByText("Televizor · Sinov filial",{exact:true}).waitFor();
 assert.equal(requests,2);assert.deepEqual(errors,[]);console.log(JSON.stringify({width,leadingZero:true,paste:true,invalidFeedback:true,noDuplicate:true,pairFixture:true}));
 await page.close();
}}finally{await browser.close()}
