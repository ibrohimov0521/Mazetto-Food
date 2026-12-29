/* global localStorage, document */
import assert from "node:assert/strict";
import {chromium} from "playwright";
const origin=new URL(process.env.CUSTOMER_WEB_QA_URL??"http://127.0.0.1:39885").origin;
assert.match(origin,/^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
const b=await chromium.launch();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{for(const width of [320,390,1440]){
 const page=await b.newPage({viewport:{width,height:844},reducedMotion:width===320?"reduce":"no-preference",serviceWorkers:"block"});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(()=>localStorage.setItem("mazetto.customer.splash.seen","1"));
 await page.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname.endsWith("/customer/auth/refresh"))return r.fulfill({status:401,json:{success:false}});if(r.request().method()!=="GET")return r.abort();return r.continue();});
 await page.goto(origin+"/ru/menu?q=sinov");
 const card=page.locator('[data-mz-card-id="qa-quick"]');
 const plus=card.locator('button[data-compact-control="add"]'),minus=card.locator('button[data-compact-control="step"]');
 const count=async()=>Number(await card.locator("output").textContent());
 await plus.waitFor();await plus.scrollIntoViewIfNeeded();
 await plus.click();assert.equal(await count(),1);
 const box=await plus.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await wait(200);assert.equal(await count(),1);await wait(600);await page.mouse.up();
 const held=await count();assert.ok(held>=4&&held<=7,held);await wait(500);assert.equal(await count(),held);
 // Cancel a hold after it begins. Subsequent ticks must stop.
 await plus.dispatchEvent("pointerdown",{pointerId:7,pointerType:"touch",isPrimary:true,button:0,bubbles:true});await wait(480);await plus.dispatchEvent("pointercancel",{pointerId:7,pointerType:"touch",bubbles:true});const cancelled=await count();await wait(350);assert.equal(await count(),cancelled);
 await minus.click();assert.equal(await count(),cancelled-1);
 const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem("mazetto.customer.cart")||"[]"));assert.equal(stored.find(x=>x.productId==="qa-quick").quantity,cancelled-1);
 await page.evaluate(()=>{let list=JSON.parse(localStorage.getItem("mazetto.customer.cart"));list.find(x=>x.productId==="qa-quick").quantity=98;localStorage.setItem("mazetto.customer.cart",JSON.stringify(list));});
 await page.reload();await plus.waitFor();await page.waitForFunction(()=>document.querySelector('[data-mz-card-id="qa-quick"] output')?.textContent==="98");
 await plus.click();assert.equal(await count(),99);assert.equal(await plus.isDisabled(),true);
 await page.goto(origin+"/ru/cart");const group=page.locator(".mf-cart-qty-cluster").first();await group.waitFor();const cartPlus=group.getByRole("button").last();assert.equal(await cartPlus.isDisabled(),true);
 const cartMinus=group.getByRole("button").first();await cartMinus.press("Enter");assert.equal(Number(await group.locator(".mf-cart-qty-value").textContent()),98);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({width,hold:held,cancel:true,limit:99,cartParity:true,errors}));await page.close();
}}finally{await b.close()}
