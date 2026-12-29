/* global localStorage, document */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:39886").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch();
try{for(const width of [320,390,1440]){
 const ctx=await browser.newContext({viewport:{width,height:850},hasTouch:width<768,isMobile:width<768});
 const user={id:"qa",isGlobalScope:true,roles:["ADMIN"],permissions:["ADMIN_ACCESS","STAFF_VIEW","STAFF_UPDATE"]};
 await ctx.addInitScript(u=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user:u,tokens:{accessToken:"qa-only",tokenType:"Bearer"}})),user);
 const stamp="2026-12-29T10:00:00.000Z";
 const staff=[{id:"a",displayName:"Fixture A",email:"a@example.invalid",updatedAt:stamp,createdAt:stamp,roles:[],isActive:true},{id:"b",displayName:"Fixture B",email:"b@example.invalid",updatedAt:stamp,createdAt:stamp,roles:[],isActive:true}];
 const writes=[];let active=0,peak=0;
 await ctx.route("**/*",async route=>{
  const request=route.request(),url=new URL(request.url());if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith("/api/v1/"))return route.continue();
  let data=[];
  if(url.pathname.endsWith("/staff/directory"))data={items:staff,hasMore:false};
  if(url.pathname.endsWith("/staff/directory/options"))data={branches:[],roles:[]};
  if(url.pathname.endsWith("/auth/me"))data=user;
  const match=/\/staff\/([ab])$/.exec(url.pathname);
  if(match&&request.method()==="PATCH"){
    active++;peak=Math.max(peak,active);const body=request.postDataJSON();writes.push({id:match[1],body});await new Promise(r=>setTimeout(r,150));active--;
    if(match[1]==="b")return route.fulfill({status:409,json:{success:false,error:{message:"Xodim boshqa joyda o‘zgargan"}}});
    staff[0].displayName=body.name;data=staff[0];
  }else if(request.method()!=="GET")return route.abort();
  return route.fulfill({json:{success:true,data}});
 });
 const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.goto(origin+"/admin/staff");await page.getByText("Fixture A",{exact:true}).filter({visible:true}).first().waitFor();
 if(width<768)await page.getByRole("checkbox",{name:"Ko‘rinayotganlarni belgilash"}).check();else await page.getByRole("checkbox",{name:"Tanlash: barchasi"}).check();
 await page.getByText("2 ta tanlandi",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Tanlanganlarni tahrirlash"}).click();
 const dialog=page.getByRole("dialog",{name:"Tanlangan xodimlar ismini tahrirlash"});
 await dialog.getByRole("textbox",{name:"Fixture A"}).fill("Updated A");
 await dialog.getByRole("textbox",{name:"Fixture B"}).fill("Updated B");
 await dialog.getByRole("button",{name:"O‘zgarishlarni ko‘rish"}).click();
 await dialog.getByText("Fixture A → Updated A",{exact:true}).waitFor();
 assert.equal(writes.length,0);
 await dialog.getByRole("button",{name:"Tasdiqlash va saqlash"}).click();
 await dialog.getByText("Fixture A: Saqlandi",{exact:true}).waitFor();
 await dialog.getByText(/Fixture B: Xodim boshqa joyda/).waitFor();
 assert.deepEqual(writes,[{id:"a",body:{name:"Updated A",expectedUpdatedAt:stamp}},{id:"b",body:{name:"Updated B",expectedUpdatedAt:stamp}}]);
 assert.equal(peak,1);assert.equal(staff[1].displayName,"Fixture B");assert.equal(staff[0].email,"a@example.invalid");
 await dialog.getByText("Yopish",{exact:true}).click();
 assert.deepEqual(errors,[]);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
 await ctx.close();console.log("PASS staff independent names, partial conflict, no identity/role changes",width);
}}finally{await browser.close()}
