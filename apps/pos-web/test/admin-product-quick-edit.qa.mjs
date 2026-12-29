/* global localStorage, document */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const origin=new URL(process.env.POS_WEB_QA_URL??"http://127.0.0.1:39886").origin;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch();
try {
 for(const width of [320,390,1440]){
  const ctx=await browser.newContext({viewport:{width,height:844},hasTouch:width<768,isMobile:width<768});
  await ctx.addInitScript(()=>localStorage.setItem("mazetto.auth.session",JSON.stringify({user:{id:"qa",isGlobalScope:true,roles:["ADMIN"],permissions:["ADMIN_ACCESS","MENU_VIEW","MENU_EDIT"]},tokens:{accessToken:"qa-only",tokenType:"Bearer"}})));
  const category={id:"cat-qa",code:"QA",name:"Fixture category",isActive:true,sortOrder:0};
  let products=Array.from({length:120},(_,i)=>({id:"row-"+i,updatedAt:"2026-12-29T10:00:00.000Z",code:"QA_"+i,name:"Fixture "+i,sellingPrice:"12345",isAvailable:true,isRecommended:false,isCombo:false,categoryId:category.id,category,sortOrder:i,catalogVisibility:"CANONICAL",variants:[]}));
  let active=0,peak=0;const writes=[];
  await ctx.route("**/*",async route=>{
   const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
   if(!url.pathname.startsWith("/api/v1/"))return route.continue();
   let data=[];
   if(url.pathname.endsWith("/menu/categories"))data=[category];
   if(url.pathname.endsWith("/menu/products"))data=products;
   if(url.pathname.endsWith("/auth/me"))data={id:"qa",isGlobalScope:true,roles:["ADMIN"],permissions:["ADMIN_ACCESS","MENU_VIEW","MENU_EDIT"]};
   const match=/\/menu\/products\/(row-\d+)\/quick-edit$/.exec(url.pathname);
   if(match&&req.method()==="PATCH"){
    active++;peak=Math.max(peak,active);
    const patch=req.postDataJSON();writes.push({id:match[1],patch});
    await new Promise(resolve=>setTimeout(resolve,250));active--;
    if(match[1]==="row-1")return route.fulfill({status:409,json:{success:false,error:{message:"Mahsulot boshqa joyda o‘zgargan. Ro‘yxatni yangilang."}}});
    data=products.find(p=>p.id===match[1]);Object.assign(data,patch,{updatedAt:"2026-12-29T10:00:01.000Z"});delete data.expectedUpdatedAt;
   }else if(req.method()!=="GET")return route.abort();
   return route.fulfill({json:{success:true,data}});
  });
  const page=await ctx.newPage();let errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(origin+"/admin/products");await page.getByText("120 / 120 ta mahsulot",{exact:true}).waitFor();
  if(width<768){await page.getByRole("button",{name:"Ko‘rinayotgan 24 tani belgilash"}).click();await page.getByText("24 ta tanlandi",{exact:true}).waitFor();}
  await page.getByRole("checkbox",{name:"Filtrdagi barchasini belgilash (120)"}).check();
  await page.getByText("120 ta tanlandi",{exact:true}).waitFor();
  assert.ok(await page.locator('[data-mz-row-selected="true"]:visible').count()>=24);
  await page.getByRole("button",{name:"Tanlanganlarni tahrirlash"}).click();
  const dialog=page.getByRole("dialog",{name:"Tanlangan mahsulotlarni tahrirlash"});
  assert.equal(await dialog.locator("details").count(),120);
  const first=dialog.locator("details").nth(0),second=dialog.locator("details").nth(1);
  await first.getByRole("textbox",{name:/Nomi/}).fill("Changed first");
  await second.locator("summary").click();
  await second.getByRole("textbox",{name:/Tartibi/}).fill("55");
  await dialog.getByRole("button",{name:"O‘zgarishlarni ko‘rish"}).click();
  assert.equal(writes.length,0);
  await dialog.getByText("Nomi: Fixture 0 → Changed first",{exact:true}).waitFor();
  await dialog.getByText("Tartibi: 1 → 55",{exact:true}).waitFor();
  await dialog.getByRole("button",{name:"Tasdiqlash va saqlash"}).click();
  await dialog.getByText(/Fixture 1: Mahsulot boshqa joyda/).waitFor();
  await dialog.getByText("Fixture 0: Saqlandi",{exact:true}).waitFor();
  assert.equal(peak,1);
  assert.deepEqual(writes,[{id:"row-0",patch:{expectedUpdatedAt:"2026-12-29T10:00:00.000Z",name:"Changed first"}},{id:"row-1",patch:{expectedUpdatedAt:"2026-12-29T10:00:00.000Z",sortOrder:55}}]);
  assert.equal(products[0].name,"Changed first");assert.equal(products[1].sortOrder,1);assert.equal(products[2].name,"Fixture 2");
  assert.equal(products[0].sellingPrice,"12345");
  await dialog.getByText("Yopish",{exact:true}).click();
  await page.getByText("119 ta tanlandi",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Tanlovni bekor qilish"}).click();
  assert.equal(await page.locator('[data-mz-row-selected="true"]:visible').count(),0);
  assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
  await ctx.close();console.log("PASS 120 rows, 2 changed fields, partial conflict, serial, unchanged rows/prices",width);
 }
}finally{await browser.close()}
