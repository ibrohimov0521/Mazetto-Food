/* global localStorage */
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = new URL(process.env.POS_WEB_QA_URL ?? "http://127.0.0.1:3488");
assert.ok(["127.0.0.1", "localhost"].includes(base.hostname));
(async()=>{const b=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {})});try{
 for(const recover of [false,true]){
 const c=await b.newContext({viewport:{width:1200,height:800}});
 await c.addInitScript(()=>localStorage.setItem('mazetto.auth.session',JSON.stringify({user:{id:'fixture-user',branchId:'demo',employeeId:'test',roles:['CASHIER'],permissions:['POS_USE','ORDER_VIEW','PAYMENT_CREATE','SHIFT_VIEW_OWN']},tokens:{accessToken:'fixture',tokenType:'Bearer'}})));
 const order={id:'demo-order',orderNumber:'TG-TEST',source:'TELEGRAM',status:'READY',paymentStatus:'PENDING',total:'114000',type:'TAKEAWAY',items:[],payments:[]};
 let changed=false, requests=[];
 await c.route('**/api/v1/**',async route=>{
 const {pathname}=new URL(route.request().url());
 let data=[];
 if(pathname.endsWith('/orders'))data=[order];
 if(pathname.endsWith('/payments/methods'))data=[{code:'CASH',name:'Naqd'}];
 if(pathname.endsWith('/cash-register/shift'))data={id:changed?'verified-shift':'stale-shift',status:'OPEN',shiftNumber:changed?53:50};
 if(pathname.endsWith('/payments/process')){
  requests.push(route.request().postDataJSON());
  if(requests.length===1){changed=recover;return route.fulfill({status:400,json:{success:false,error:{message:'Open shift not found for this employee and branch'}}})}
  data={order:{...order,paymentStatus:'PAID',receipts:[]}};
 }
 return route.fulfill({headers:{'cache-control':'no-store'},json:{success:true,data}});
 });
 const pg=await c.newPage();await pg.goto(new URL('/pos/payment', base).href);
 const formPay=pg.getByRole('button',{name:/Tasdiqlashga/});await formPay.click({timeout:30000});
 const confirm=pg.getByRole('dialog');const send=()=>confirm.getByRole('button',{name:/lovni qabul qilish/}).click();
 await send();await confirm.waitFor({state:'hidden'});
 await pg.getByText('To\'lov yozilmadi.',{exact:false}).waitFor();
 assert.equal(requests.length,1);assert.equal(requests[0].shiftId,'stale-shift');
 if(!recover){
  await pg.getByRole('button',{name:'Qayta urinish'}).click();
  assert.equal(await formPay.isEnabled(),false);assert.equal(await confirm.count(),0);assert.equal(requests.length,1);
 }else{
  await formPay.click({timeout:8500}).catch(async e=>{ console.log('enabled',await formPay.isEnabled(),'body',(await pg.locator('main').innerText()).slice(-1100));throw e; }); await confirm.waitFor();assert.match(await confirm.innerText(),/#53/);assert.equal(requests.length,1);
  await send();await confirm.waitFor({state:'hidden'});assert.equal(requests.length,2);assert.equal(requests[1].shiftId,'verified-shift');
 }
 console.log('PASS',recover?'new shift needs explicit confirmation':'rejected shift cannot re-submit');await c.close()
 }
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
