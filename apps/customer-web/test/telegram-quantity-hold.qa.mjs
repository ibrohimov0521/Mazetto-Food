import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.env.CUSTOMER_WEB_QA_URL??"http://127.0.0.1:39885").origin;
assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const b=await chromium.launch(),delay=ms=>new Promise(r=>setTimeout(r,ms));
try{for(const width of [320,390,430]){
 const page=await b.newPage({viewport:{width,height:780},serviceWorkers:"block"});
 let qty=1,active=0,peak=0,calls=0,fail=false;
 const product={id:"qa-product",revision:"fixture",name:"Sinov lavash",price:20000,category:{id:"lavash",name:"Lavashlar"},variants:[],modifiers:[]};
 const cart=()=>({total:String(qty*20000),items:qty?[{id:"qa-row",productId:product.id,name:product.name,variant:null,quantity:qty,unitPrice:"20000",lineTotal:String(qty*20000),modifiers:[]}]:[]});
 await page.route("**/*",async r=>{
  const u=new URL(r.request().url());
  if(u.hostname==="telegram.org"&&u.pathname==="/js/telegram-web-app.js")return r.fulfill({contentType:"application/javascript",body:'window.Telegram={WebApp:{initData:"fixture",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}'});
  if(u.origin!==origin)return r.abort();if(!u.pathname.startsWith("/api/"))return r.continue();
  const action=u.pathname.split("/mini-app/")[1];const json=data=>r.fulfill({json:{success:true,data}});
  if(action==="menu")return json({products:[product],categories:[{id:"lavash",name:"Lavashlar",code:"LAVASH",miniCategories:[]}],linked:true,cart:cart()});
  if(action==="cart/view")return json(cart());
  if(action==="cart/quantity"){
   const payload=r.request().postDataJSON();assert.equal(payload.expected,qty);calls++;active++;peak=Math.max(peak,active);await delay(220);
   try{if(fail){fail=false;return await r.fulfill({status:503,json:{success:false,error:{message:"Fixture failure"}}});}
    qty+=payload.operation==="inc"?1:-1;return await json({...cart(),changed:true});
   }finally{active--;}
  }
  if(action==="checkout/active")return json([]);
  if(action==="profile")return json({name:"Fixture",phone:"+998901234567",favorites:[],addresses:[]});
  return json([]);
 });
 await page.goto(origin+"/telegram");
 const stepper=page.getByRole("group",{name:"Sinov lavash miqdori"}),plus=stepper.getByRole("button").last();
 await plus.waitFor();const count=async()=>Number(await stepper.locator("output").textContent());
 assert.equal(await count(),1);
 const box=await plus.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await delay(1050);await page.mouse.up();const releasedCalls=calls;await delay(500);
 assert.ok(qty>=3&&qty<=5,qty);assert.equal(await count(),qty);assert.equal(peak,1);assert.equal(calls,releasedCalls);
 // A failed server update rolls the optimistic estimate back.
 fail=true;const before=qty;await plus.click();await delay(50);assert.equal(await count(),before+1);await delay(500);assert.equal(await count(),before);assert.equal(qty,before);
 await page.getByRole("button",{name:/Savat/}).first().click();
 const cartGroup=page.getByRole("group",{name:"Sinov lavash",exact:true});
 await cartGroup.waitFor();const cartPlus=cartGroup.getByRole("button",{name:/oshirish/});
 await cartPlus.click();await delay(400);assert.equal(qty,before+1);assert.equal(peak,1);
 console.log(JSON.stringify({width,held:before,serial:peak,rollback:true,cart:true,calls}));await page.close();
}}finally{await b.close()}
