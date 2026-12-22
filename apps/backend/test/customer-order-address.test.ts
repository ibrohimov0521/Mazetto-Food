import assert from "node:assert/strict";
import test from "node:test";
import { originalAddressPoint, validateAddressMove } from "../src/modules/customers/customer-order-address";

const start={latitude:41.3123,longitude:69.28,address:"Test ko‘chasi",house:"42",source:"map" as const};
const move=(meters:number)=>({...start,latitude:start.latitude+meters/111194.9266});
test("100m from original pin, not from previously moved pin",()=>{
  const first=validateAddressMove(start,move(98));
  assert.deepEqual(first.anchor,{latitude:start.latitude,longitude:start.longitude});
  assert.throws(()=>validateAddressMove({...first.location,originalPoint:first.anchor},move(150)),/100 metr/);
  assert.doesNotThrow(()=>validateAddressMove({...first.location,originalPoint:first.anchor},move(99)));
  assert.throws(()=>validateAddressMove(start,move(101)),/100 metr/);
});
test("missing or malformed immutable original pin fails closed",()=>{
  assert.equal(originalAddressPoint(null),null);
  assert.throws(()=>validateAddressMove(null,move(0)),/100 metr/);
  assert.throws(()=>validateAddressMove({...start,originalPoint:{latitude:"invalid",longitude:0}},move(0)),/100 metr/);
  assert.throws(()=>validateAddressMove(start,{...start,latitude:0,longitude:0}));
});

test("address update scopes and locks order, updates both records and preserves money", async()=>{
  const { updateCustomerOrderAddress }=await import("../src/modules/customers/customer-order-address");
  const writes: {table:string;data:Record<string,unknown>}[]=[];
  let location:unknown=start;
  let locked=false;
  const row={status:"SERVED",id:"order-internal",branchId:"branch",version:7,orderState:"ACCEPTED"};
  const tx={
    customerOrder:{
      findFirst:async({where,select}: {where:{customerId:string;branch:{tenantId:string};customer:{tenantId:string};order:{tenantId:string};type:string};select:{orderId?:boolean}})=>{
        if(where.customerId!=="owner"||where.branch.tenantId!=="tenant"||where.customer.tenantId!=="tenant"||where.order.tenantId!=="tenant"||where.type!=="DELIVERY")return null;
        if(select.orderId)return {orderId:row.id};
        assert.equal(locked,true);return {deliveryLocation:location,order:row};
      },
      update:async({data}:{data:Record<string,unknown>})=>{assert.equal(locked,true);writes.push({table:"customerOrder",data});location=data.deliveryLocation;}
    },
    order:{update:async({data}:{data:Record<string,unknown>})=>{assert.equal(locked,true);writes.push({table:"order",data});return {version:8};}},
    $executeRaw:async()=>{locked=true;return 1;},
    orderEvent:{create:async({data}:{data:Record<string,unknown>})=>{writes.push({table:"event",data});return {id:"event",createdAt:new Date()};}},
    $queryRaw:async()=>[{branchRevision:1n}],
    outboxEvent:{create:async()=>({})},
  };
  const db={$transaction:async(fn:(value:typeof tx)=>Promise<unknown>)=>{locked=false;return fn(tx);}} as unknown as import("../src/prisma/prisma.service").PrismaService;
  await assert.rejects(updateCustomerOrderAddress(db,"other","tenant","customer-order",move(0),"CUSTOMER_WEB"));
  assert.equal(writes.length,0);
  await updateCustomerOrderAddress(db,"owner","tenant","customer-order",move(98),"TELEGRAM");
  assert.equal(writes.length,3);
  assert.deepEqual(Object.keys(writes[0]!.data).sort(),["deliveryAddress","deliveryLocation"]);
  assert.deepEqual(Object.keys(writes[1]!.data).sort(),["deliveryAddress","deliveryLocation","version"]);
  assert.equal(writes[2]!.data.eventType,"OrderDeliveryAddressUpdated");
  await assert.rejects(updateCustomerOrderAddress(db,"owner","tenant","customer-order",move(150),"CUSTOMER_WEB"));
  row.status="COMPLETED";await assert.rejects(updateCustomerOrderAddress(db,"owner","tenant","customer-order",move(99),"CUSTOMER_WEB"));
  assert.equal(writes.length,3);
});
