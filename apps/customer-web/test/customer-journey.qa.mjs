/* global document, localStorage */
import assert from "node:assert/strict";
const { chromium } = await import(process.env.MAZETTO_QA_PLAYWRIGHT_MODULE ?? "playwright");
const origin = new URL(process.argv[2] ?? "http://127.0.0.1:43741").origin;
assert.match(origin, /^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/);
const browser = await chromium.launch();
const cart = { total:"38000", items:[{id:"line",productId:"p",name:"Sinov lavash",quantity:1,unitPrice:"38000",lineTotal:"38000",modifiers:[]}] };
const location={latitude:41.3123,longitude:69.28,source:"map",address:"Sinov ko‘chasi",house:"42",apartment:"8",entrance:"2",floor:"3",landmark:""};
const order={id:"order-test",number:"TG-42",statusCode:"NEW",status:"Yangi buyurtma",type:"DELIVERY",total:"44500",createdAt:new Date().toISOString()};
const restaurant={latitude:41.31,longitude:69.278};
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=","base64");
const shot=async(page,name)=>{if(process.env.QA_OUT)await page.screenshot({path:process.env.QA_OUT+"/"+name+".png",animations:"disabled"});};
try {
for (const width of [320,390,430,1440]) for(const locale of ["uz","ru"]) {
 const ru=locale==="ru";
 const page=await browser.newPage({viewport:{width,height:780},isMobile:width<768,hasTouch:width<768,serviceWorkers:"block",reducedMotion:"reduce"});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(lang=>localStorage.setItem("mazetto.telegram.locale",lang),locale);
 let confirmed=false, confirmations=0, addressEdits=0, quoteCalls=0, status="NEW";
 const product={id:"p",name:"Sinov lavash",price:38000,revision:"fixture",category:{id:"lavash",name:"Lavashlar"},variants:[],modifiers:[],imageUrl:null};
 await page.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==="telegram.org") return route.fulfill({contentType:"application/javascript",body:'window.Telegram={WebApp:{initData:"fixture-journey",ready(){},expand(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}};'});
  if(url.hostname.includes("tile.")||url.hostname.includes("basemaps"))return route.fulfill({contentType:"image/png",body:png});
  if(url.origin!==origin)return route.abort();
  if(!url.pathname.startsWith("/api/"))return route.continue();
  const action=url.pathname.split("/mini-app/")[1];
  const payload=route.request().postDataJSON();
  const reply=data=>route.fulfill({json:{success:true,data}});
  const current={...order,statusCode:status};
  if(action==="menu")return reply({linked:true,cart:confirmed?null:cart,botLink:null,products:[product],categories:[{id:"lavash",code:"LAVASH",name:"Lavashlar"}]});
  if(action==="cart/view")return reply(confirmed?null:cart);
  if(action==="checkout/active")return reply(confirmed&&status!=="COMPLETED"?[current]:[]);
  if(action==="checkout/options")return reply({branches:[{id:"branch",name:"Sinov filial",pickup:true,delivery:true,coordinates:restaurant}],delivery:true,addresses:[{id:"saved",label:"Sinov manzil"}],recipientPhone:"+998900000000"});
  if(action==="checkout/quote"){quoteCalls++;const delivery=!!payload.addressId||!!payload.location;return reply({ref:delivery?"delivery-fixture":"pickup-fixture",subtotal:cart.total,deliveryFee:delivery?"6500":"0",total:delivery?"44500":"38000",address:delivery?"Sinov ko‘chasi, 42":null,items:cart.items});}
  if(action==="checkout/confirm"){assert.equal(payload.ref,"delivery-fixture");confirmations++;confirmed=true;return reply(current);}
  if(action==="checkout/orders")return reply(confirmed?[current]:[]);
  if(action==="checkout/order")return reply({...current,subtotal:"38000",deliveryFee:"6500",address:"Sinov ko‘chasi, 42",deliveryLocation:location,branchName:"Sinov filial",paymentMethod:"CASH",supportPhone:"+998900000000",items:cart.items});
  if(action==="checkout/tracking")return reply(status==="SERVED"?{status:"active",restaurant,destination:location,courierPhone:"+998900000000",location:{latitude:41.311,longitude:69.279,updatedAt:new Date().toISOString()}}:{status:"waiting",restaurant,destination:location,location:null});
  if(action==="checkout/address"){addressEdits++;return reply({deliveryLocation:payload.location});}
  if(action==="profile")return reply({name:"Test",phone:"+998900000000",addresses:[],favorites:[]});
  return route.abort();
 });
 await page.goto(origin+"/telegram");
 const pill=page.locator("button").filter({hasText:/38[\s,.'\u202f]*000/}).last();
 await pill.waitFor();
 assert.equal(await page.locator("header nav button").count(),2);
 assert.equal(await page.locator("header nav button").filter({hasText:ru?"Заказы":"Buyurtmalar"}).count(),0);
 await shot(page,"tg-menu-"+width+"-"+locale);
 await pill.click();
 await page.getByRole("button",{name:ru?"К оплате":"To‘lovga",exact:true}).click();
 await page.getByRole("button",{name:ru?"Доставка":"Yetkazib berish",exact:true}).click();
 await page.getByRole("combobox",{name:ru?"Адрес доставки":"Yetkazish manzili"}).selectOption("saved");
 const submit=page.getByRole("button",{name:ru?/Оформить заказ · 44[\s,.]*500/:/Buyurtma berish · 44[\s,.]*500/});
 await submit.waitFor();
 assert.equal(confirmations,0);
 assert.ok(quoteCalls>=1);
 assert.ok(await page.locator("header").first().isHidden());
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
 await shot(page,"tg-checkout-"+width+"-"+locale);
 await submit.click();
 await page.locator("dialog[open]").waitFor();
 await page.locator(".mz-tracking-restaurant").waitFor();
 await page.locator(".mz-tracking-destination").waitFor();
 assert.equal(await page.locator(".mz-tracking-courier").count(),0);
 assert.equal(confirmations,1);
 const mapLayout=await page.locator("dialog[data-customer-tracking]").evaluate(node=>{
   const dialog=node.getBoundingClientRect(),sheet=node.querySelector('[class*="sheet"]').getBoundingClientRect();
   const icons=[...node.querySelectorAll('[class*="journeyActions"] svg')].map(e=>e.getBoundingClientRect());
   return {height:dialog.height,width:dialog.width,map:node.querySelector(".leaflet-container").getBoundingClientRect().height,sheet:sheet.height,left:sheet.left,icons:icons.map(r=>({width:r.width,height:r.height,y:r.y}))};
 });
 assert.ok(mapLayout.map>=mapLayout.height-1);
 assert.ok(mapLayout.sheet<=mapLayout.height*.44+1 && mapLayout.left>=7);
 assert.equal(mapLayout.icons.length,3);
 assert.ok(mapLayout.icons.every(r=>r.width===44&&r.height===44&&Math.abs(r.y-mapLayout.icons[0].y)<1));
 await shot(page,"tg-tracking-new-"+width+"-"+locale);
 const edit=page.getByRole("button",{name:ru?"Детали адреса":"Manzil tafsilotlari",exact:true});
 await edit.click();
 await page.locator(".mf-edit-order-address[open]").waitFor();
 assert.match(await page.locator(".mf-edit-order-address [data-over-limit]").innerText(),/0 \/ 100/);
 await page.getByRole("button",{name:ru?"Сохранить адрес":"Manzilni saqlash",exact:true}).click();
 await page.locator(".mf-edit-order-address[open]").waitFor({state:"detached"});
 assert.equal(addressEdits,1);
 assert.equal(await page.locator("#telegram-order-details").count(),0,"Address-only action returns to compact list");
 await page.getByRole("button",{name:ru?"Назад":"Orqaga",exact:true}).first().click();
 const activeCard=page.getByRole("button").filter({hasText:"TG-42"});
 await activeCard.waitFor();
 status="SERVED";
 await page.reload();
 await activeCard.click();
 await page.locator(".mz-tracking-courier").waitFor();
 assert.equal(await page.getByRole("link",{name:ru?"Связаться с курьером":"Kuryer bilan aloqa"}).getAttribute("href"),"tel:+998900000000");
 await shot(page,"tg-tracking-served-"+width+"-"+locale);
 status="COMPLETED";
 await page.reload();
 await page.getByRole("button",{name:ru?"Меню":"Menyu",exact:true}).waitFor();
 assert.equal(await activeCard.count(),0);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
 assert.deepEqual(errors,[]);
 console.log("PASS Telegram",width,locale,"quotes",quoteCalls,"confirmation",confirmations,"address",addressEdits);
 await page.close();
}
} finally {await browser.close();}
